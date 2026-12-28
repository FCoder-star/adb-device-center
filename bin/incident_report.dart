import 'dart:convert';
import 'dart:io';
import 'android_artifacts.dart';

Future<({Directory directory, File file, String filename})> captureIncident(String adb, String serial, String? package, String note, {File? recordedLog, Map<String, Object?>? reproduction}) async {
  final directory = await Directory.systemTemp.createTemp('device-center-incident-');
  final created = DateTime.now().toUtc().toIso8601String();
  final entries = <Map<String, Object?>>[];
  try {
    Future<void> capture(String filename, List<String> args, {bool binary = false}) async {
      final started = DateTime.now().toUtc().toIso8601String();
      try {
        final result = await artifactRun(adb, ['-s', serial, ...args], binary: binary);
        if (result.exitCode != 0) throw StateError('退出码 ${result.exitCode}：${result.stderr}');
        final file = File('${directory.path}/$filename');
        if (binary) {
          final bytes = result.stdout as List<int>;
          const signature = [137, 80, 78, 71, 13, 10, 26, 10];
          if (bytes.length < 8 || List.generate(8, (i) => bytes[i] == signature[i]).contains(false)) throw StateError('设备未返回有效 PNG 截图');
          await file.writeAsBytes(bytes);
        } else { await file.writeAsString(result.stdout.toString()); }
        entries.add({'file': filename, 'status': 'ok', 'capturedAt': started, 'stderr': result.stderr.toString()});
      } catch (error) { entries.add({'file': filename, 'status': 'failed', 'capturedAt': started, 'error': error.toString()}); }
    }
    await Future.wait([
      capture('screenshot.png', ['exec-out', 'screencap', '-p'], binary: true),
      if (recordedLog == null) capture('logcat.txt', ['logcat', '-d', '-b', 'main', '-b', 'system', '-b', 'crash', '-v', 'threadtime', '-t', '2000']),
      capture('device-properties.txt', ['shell', 'getprop']),
      if (package != null) capture('app-package.txt', ['shell', 'dumpsys', 'package', package]),
      if (package != null) capture('app-memory.txt', ['shell', 'dumpsys', 'meminfo', package]),
    ]);
    if (recordedLog != null) {
      await recordedLog.copy('${directory.path}/logcat.txt');
      await File('${directory.path}/reproduction.json').writeAsString(const JsonEncoder.withIndent('  ').convert(reproduction));
      entries.add({'file': 'logcat.txt', 'status': reproduction?['warning'] != null ? 'partial' : 'ok', 'warning': reproduction?['warning'], 'startedAt': reproduction?['startedAt'], 'endedAt': reproduction?['endedAt']});
    }
    if (package == null) entries.add({'file': 'app-package.txt / app-memory.txt', 'status': 'skipped', 'reason': '未选择目标应用'});
    final appRaw = File('${directory.path}/app-package.txt');
    String? versionCode, versionName;
    if (appRaw.existsSync()) {
      final raw = await appRaw.readAsString();
      versionCode = RegExp(r'\bversionCode=(\d+)').firstMatch(raw)?.group(1);
      versionName = RegExp(r'\bversionName=([^\s]+)').firstMatch(raw)?.group(1);
      if (versionCode == null) entries.add({'file': 'app-version', 'status': 'failed', 'reason': '应用未安装或版本信息不可读取'});
    }
    entries.sort((a, b) => a['file'].toString().compareTo(b['file'].toString()));
    final manifest = {'createdAt': created, 'finishedAt': DateTime.now().toUtc().toIso8601String(), 'serial': serial, 'packageName': package, 'versionName': versionName, 'versionCode': versionCode, 'note': note, 'reproduction': reproduction, 'logScope': recordedLog == null ? '设备 main/system/crash 缓冲区最近 2000 条日志' : '从开始复现到结束之间持续收集的设备日志（起始边界精度为 1 秒）；最多 15 分钟 / 20 MiB', 'partial': entries.any((e) => e['status'] != 'ok'), 'entries': entries};
    await File('${directory.path}/manifest.json').writeAsString(const JsonEncoder.withIndent('  ').convert(manifest));
    await File('${directory.path}/README.txt').writeAsString('Device Center 问题现场\n时间（UTC）：$created\n设备：$serial\n应用：${package ?? '未选择'}\n版本：${versionName ?? '未读取'} (${versionCode ?? '-'})\n\n复现说明：\n$note\n\n截图和近期设备日志、系统信息、应用版本及内存数据在同一轮采集，但不是原子快照。日志包含设备上其他应用的记录。请查看 manifest.json 中每项的状态，采集失败不会伪装为成功。\n');
    final zip = await artifactExecutable('zip');
    if (zip == null) throw StateError('未找到 zip 压缩工具，无法导出问题现场');
    final files = directory.listSync().whereType<File>().map((f) => f.uri.pathSegments.last).toList();
    final archive = File('${directory.path}/incident.zip');
    final packed = await artifactRun(zip, ['-q', archive.path, ...files], workingDirectory: directory.path);
    if (packed.exitCode != 0 || !archive.existsSync()) throw StateError('问题现场打包失败：${packed.stderr}');
    return (directory: directory, file: archive, filename: 'device-incident-${created.replaceAll(RegExp(r'[^0-9]'), '')}.zip');
  } catch (_) { await directory.delete(recursive: true); rethrow; }
}
