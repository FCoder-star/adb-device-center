part of 'server.dart';

Future<Object> _workbench(Map<String, dynamic> body) async {
  final serial = body['serial'] as String;
  _validateSerial(serial);
  if (_isIosSimulator(serial)) throw UnsupportedError('仅支持 Android');
  final adb = await _requireAdb();
  Future<String> run(List<String> args) async {
    final result = await _run(adb, ['-s', serial, ...args]);
    if (result.exitCode != 0) throw StateError('ADB 操作失败 ${result.stderr}');
    return result.stdout.toString().trim();
  }

  switch (body['action']) {
    case 'foreground':
      for (final args in [
        ['activity', 'activities'],
        ['window', 'windows'],
      ]) {
        final dump = await run(['shell', 'dumpsys', ...args]);
        for (final key in [
          'topResumedActivity',
          'mResumedActivity',
          'ResumedActivity',
          'mFocusedApp',
          'mCurrentFocus',
        ]) {
          for (final line in dump.split('\n').where((l) => l.contains(key))) {
            final match = RegExp(r'([\w.]+)/([\w.$]+)').firstMatch(line);
            if (match != null) {
              final pkg = match[1]!, cls = match[2]!;
              return {
                '包名': pkg,
                'Activity': cls.startsWith('.') ? '$pkg$cls' : cls,
                '组件': match[0],
                '来源': key,
              };
            }
          }
        }
      }
      throw StateError('未找到前台页面，请解锁设备后刷新');
    case 'apk-info':
    case 'apk-save':
      final pkg = body['package'] as String;
      _validatePackageName(pkg);
      final paths = (await run(['shell', 'pm', 'path', pkg]))
          .split('\n')
          .map((s) => s.trim())
          .where((s) => s.startsWith('package:'))
          .map((s) => s.substring(8))
          .where((s) => s.endsWith('.apk') && !s.contains('..'))
          .toList();
      if (paths.isEmpty) throw StateError('未找到应用');
      if (body['action'] == 'apk-save') {
        final file = body['file'] as String;
        final thirdParty = await run([
          'shell',
          'pm',
          'list',
          'packages',
          '-3',
          pkg,
        ]);
        if (!thirdParty
                .split('\n')
                .map((l) => l.trim())
                .contains('package:$pkg') ||
            !paths.contains(file) ||
            !file.startsWith('/data/app/'))
          throw ArgumentError('仅可提取当前用户安装的第三方 APK');
        return _ApkDownload(serial, file);
      }
      final dump = await run(['shell', 'dumpsys', 'package', pkg]);
      final fields = <String, String>{'包名': pkg};
      for (final entry in {
        'versionName': '版本',
        'versionCode': '版本号',
        'minSdk': '最低 SDK',
        'targetSdk': '目标 SDK',
        'primaryCpuAbi': 'CPU 架构',
        'installerPackageName': '安装来源',
        'firstInstallTime': '首次安装',
        'lastUpdateTime': '上次更新',
      }.entries) {
        final value = RegExp('\\b' + entry.key + r'=(\S+(?: \d\d:\d\d:\d\d)?)')
            .firstMatch(dump)?[1];
        if (value != null) fields[entry.value] = value;
      }
      return {'fields': fields, 'paths': paths};
    case 'explorer':
      final dir = _validateDownloadDirectory(body['dir'] as String);
      String child(String key) {
        final name = body[key] as String;
        if (name.trim().isEmpty || name == '.' || name.contains('/'))
          throw ArgumentError('请输入合法文件名');
        final path = '$dir/$name';
        _validateDownloadPath(path);
        return _shellQuote(path);
      }
      final command = switch (body['op']) {
        'mkdir' => 'mkdir ${child("name")}',
        'rename' =>
          'test ! -e ${child("to")} && mv -n ${child("name")} ${child("to")}',
        'delete' => 'rm ${child("name")}',
        'rmdir' => 'rmdir ${child("name")}',
        null => null,
        _ => throw ArgumentError('不支持该文件操作'),
      };
      if (command != null) await run(['shell', command]);
      return _androidEntries(serial, dir);
    // commands
    default:
      throw ArgumentError('未知操作');
  }
}

class _ApkDownload {
  final String serial, path;
  _ApkDownload(this.serial, this.path);
}
