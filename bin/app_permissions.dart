import 'dart:io';
import 'android_artifacts.dart';

typedef PermissionRunner =
    Future<ProcessResult> Function(String executable, List<String> args);

// Read only the installed package and the selected Android user's runtime section.
// Install/signature permissions and other users must never become editable rows.
Map<String, Object?> parseAppPermissions(
  String dump,
  String package,
  int user,
) {
  final lines = dump.split('\n');
  var inPackage = false, inUser = false, inRuntime = false, installed = false;
  var packageIndent = -1, userIndent = -1, runtimeIndent = -1;
  int? targetSdk;
  final permissions = <Map<String, Object?>>[];
  for (final line in lines) {
    final trimmed = line.trim();
    if (trimmed.isEmpty) continue;
    final indent = line.length - line.trimLeft().length;
    final packageHeader = RegExp(r'^Package \[([^\]]+)\]').firstMatch(trimmed);
    if (packageHeader != null) {
      if (inPackage) break;
      inPackage = packageHeader[1] == package;
      if (inPackage) packageIndent = indent;
      continue;
    }
    if (!inPackage) continue;
    if (indent <= packageIndent) break;
    final sdk = RegExp(r'\btargetSdk=(\d+)').firstMatch(trimmed);
    if (sdk != null) targetSdk = int.parse(sdk[1]!);
    final userHeader = RegExp(r'^User (\d+):').firstMatch(trimmed);
    if (userHeader != null) {
      inUser = int.parse(userHeader[1]!) == user;
      inRuntime = false;
      userIndent = indent;
      if (inUser) installed = RegExp(r'\binstalled=true\b').hasMatch(trimmed);
      continue;
    }
    if (!inUser) continue;
    if (indent <= userIndent) {
      inUser = false;
      inRuntime = false;
      continue;
    }
    if (trimmed == 'runtime permissions:') {
      inRuntime = true;
      runtimeIndent = indent;
      continue;
    }
    if (inRuntime && indent <= runtimeIndent) inRuntime = false;
    if (!inRuntime) continue;
    final entry = RegExp(
      r'^([A-Za-z][A-Za-z0-9_.]+): granted=(true|false), flags=\[([^\]]*)\]',
    ).firstMatch(trimmed);
    if (entry == null) continue;
    final flags = entry[3]!
        .split(RegExp(r'[|,\s]+'))
        .where((s) => s.isNotEmpty)
        .toList();
    final fixed = flags.any(
      (flag) => flag == 'SYSTEM_FIXED' || flag == 'POLICY_FIXED',
    );
    permissions.add({
      'name': entry[1]!,
      'granted': entry[2] == 'true',
      'flags': flags,
      'editable': !fixed && targetSdk != null && targetSdk >= 23,
      'reason': fixed
          ? '由系统或管理策略固定，请在设备设置中查看'
          : targetSdk == null || targetSdk < 23
          ? '旧版应用或无法确定目标 SDK，请在设备设置中调整'
          : '',
    });
  }
  if (!installed) throw StateError('当前 Android 用户未安装此应用，或设备未返回可识别的权限信息');
  return {'userId': user, 'targetSdk': targetSdk, 'permissions': permissions};
}

class AppPermissions {
  AppPermissions(this.findAdb, {PermissionRunner? run, Set<String>? busy})
    : run = run ?? ((exe, args) => artifactRun(exe, args)),
      busy = busy ?? <String>{};
  final Future<String> Function() findAdb;
  final PermissionRunner run;
  final Set<String> busy;

  void validate(String serial, String package) {
    if (!RegExp(r'^[A-Za-z0-9._:-]+$').hasMatch(serial) ||
        serial.startsWith('ios-'))
      throw ArgumentError('仅支持 Android 设备');
    if (!RegExp(
      r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$',
    ).hasMatch(package))
      throw ArgumentError('应用包名无效');
  }

  Future<Map<String, Object?>> read(String serial, String package) async {
    validate(serial, package);
    final adb = await findAdb();
    final current = await run(adb, [
      '-s',
      serial,
      'shell',
      'am',
      'get-current-user',
    ]);
    final user = int.tryParse(current.stdout.toString().trim());
    if (current.exitCode != 0 || user == null || user < 0)
      throw StateError('无法确定当前 Android 用户，请确认设备在线');
    final result = await run(adb, [
      '-s',
      serial,
      'shell',
      'dumpsys',
      'package',
      package,
    ]);
    if (result.exitCode != 0) throw StateError('读取权限失败：${result.stderr}');
    return {
      'serial': serial,
      'package': package,
      ...parseAppPermissions(result.stdout.toString(), package, user),
    };
  }

  Future<Map<String, Object?>> change(
    String serial,
    String package,
    Map<String, dynamic> body,
  ) async {
    validate(serial, package);
    final action = body['action'];
    if (!['grant', 'revoke', 'reset', 'resetAll'].contains(action))
      throw ArgumentError('不支持的权限操作');
    if (body['confirmed'] != true || body['userId'] is! int)
      throw ArgumentError('请先读取并确认目标应用的权限');
    final key = '$serial/$package';
    if (!busy.add(key)) throw StateError('该应用正在调整权限或重置，请稍候');
    try {
      final before = await read(serial, package);
      final user = before['userId'] as int;
      if (user != body['userId']) throw StateError('Android 用户已切换，请刷新权限后重试');
      final entries = (before['permissions'] as List<Map<String, Object?>>);
      final selected = entries
          .where(
            (p) => action == 'resetAll'
                ? p['editable'] == true
                : p['name'] == body['permission'],
          )
          .toList();
      if (selected.isEmpty || selected.any((p) => p['editable'] != true))
        throw ArgumentError('该权限不支持网页操作，请使用设备权限设置');
      // Background location depends on foreground location. Revoke it first.
      selected.sort(
        (a, b) => a['name'] == b['name']
            ? 0
            : a['name'] == 'android.permission.ACCESS_BACKGROUND_LOCATION'
            ? -1
            : b['name'] == 'android.permission.ACCESS_BACKGROUND_LOCATION'
            ? 1
            : (a['name'] as String).compareTo(b['name'] as String),
      );
      final adb = await findAdb();
      final outcomes = <Map<String, Object?>>[];
      for (final permission in selected) {
        final name = permission['name'] as String;
        final steps = <Map<String, Object?>>[];
        final commands = <List<String>>[
          [
            action == 'grant' ? 'grant' : 'revoke',
            '--user',
            '$user',
            package,
            name,
          ],
          if (action == 'reset' || action == 'resetAll')
            [
              'clear-permission-flags',
              '--user',
              '$user',
              package,
              name,
              'user-set',
              'user-fixed',
            ],
        ];
        for (final command in commands) {
          try {
            final result = await run(adb, [
              '-s',
              serial,
              'shell',
              'pm',
              ...command,
            ]);
            final output = '${result.stdout}\n${result.stderr}'.trim();
            final success =
                result.exitCode == 0 &&
                !RegExp(
                  r'Exception|Error:|Failure|not allowed',
                  caseSensitive: false,
                ).hasMatch(output);
            steps.add({
              'command': command.first,
              'success': success,
              'output': output,
            });
            if (!success) break;
          } catch (error) {
            steps.add({
              'command': command.first,
              'success': false,
              'output': '$error',
            });
            break;
          }
        }
        outcomes.add({
          'permission': name,
          'success': steps.every((s) => s['success'] == true),
          'steps': steps,
        });
      }
      Map<String, Object?>? after;
      String? warning;
      try {
        after = await read(serial, package);
        if (after['userId'] != user) {
          after = null;
          warning = '操作完成后 Android 用户已切换，请重新读取状态';
        }
      } catch (error) {
        warning = '操作已执行，但无法读取最新状态：$error';
      }
      for (final item in outcomes) {
        if (item['success'] != true) continue;
        final matches =
            (after?['permissions'] as List<Map<String, Object?>>? ?? []).where(
              (p) => p['name'] == item['permission'],
            );
        final latest = matches.isEmpty ? null : matches.first;
        final flags = latest?['flags'] as List<String>? ?? [];
        final verified =
            latest != null &&
            latest['granted'] == (action == 'grant') &&
            (!(action == 'reset' || action == 'resetAll') ||
                !flags.any((f) => f == 'USER_SET' || f == 'USER_FIXED'));
        item['success'] = verified;
        if (!verified) item['warning'] = '命令已执行，未确认权限达到预期状态，请刷新或在设备设置中检查';
      }
      return {
        'serial': serial,
        'package': package,
        'userId': user,
        'success': outcomes.every((o) => o['success'] == true),
        'results': outcomes,
        'snapshot': after,
        'warning': warning,
      };
    } finally {
      busy.remove(key);
    }
  }
}
