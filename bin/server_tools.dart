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
    // commands
    default:
      throw ArgumentError('未知操作');
  }
}
