import 'dart:async';
import 'dart:io';
import '../bin/scrcpy.dart';

void check(bool value, String description) {
  if (!value) throw StateError(description);
  stdout.writeln('PASS $description');
}

Future<void> main() async {
  final temporary = await Directory.systemTemp.createTemp('scrcpy-manager-test-');
  final scrcpy = File('${temporary.path}/scrcpy');
  final adb = File('${temporary.path}/adb');
  await scrcpy.writeAsString(r'''#!/bin/sh
if [ "$1" = "--version" ]; then echo 'scrcpy 3.3.1'; exit 0; fi
if [ "$2" = "fail" ]; then echo 'ERROR: encoder failed' >&2; exit 1; fi
if [ "$2" = "manual-close" ]; then echo 'INFO: Texture: 1080x1920'; exit 0; fi
if [ "$2" = "buffered" ]; then exec sleep 30; fi
echo 'INFO: Texture: 1080x1920'
exec sleep 30
''');
  await adb.writeAsString(r'''#!/bin/sh
if [ "$2" = "offline" ]; then echo 'device unauthorized' >&2; exit 1; fi
if [ "$3" = "get-state" ]; then echo device; else echo 29; fi
''');
  await Process.run('/bin/chmod', ['+x', scrcpy.path, adb.path]);
  final manager = ScrcpyManager(findExecutable: () async => scrcpy.path, findAdb: () async => adb.path);
  try {
    check((await manager.health())['ready'] == true, 'detect supported version');
    final absent = ScrcpyManager(findExecutable: () async => null, findAdb: () async => adb.path);
    check((await absent.health())['ready'] == false, 'missing dependency is actionable');
    for (final invalid in <Map<String, dynamic>>[
      {'preset': 'bad'}, {'preset': 'custom', 'maxFps': 0}, {'audio': 'yes'},
      {'control': false, 'turnScreenOff': true}, {'extra': '--record=/tmp/file'},
    ]) {
      var rejected = false;
      try { ScrcpyManager.options(invalid); } on ArgumentError { rejected = true; }
      check(rejected, 'reject invalid configuration $invalid');
    }
    final defaults = ScrcpyManager.options({});
    final args = ScrcpyManager.arguments('phone:5555', defaults);
    check(args.contains('--no-audio') && args[1] == 'phone:5555' && args.contains('--video-bit-rate=8M'), 'safe default arguments target exact device');
    var iosRejected = false;
    try { await manager.start('ios-simulator:abc', {}); } on ArgumentError { iosRejected = true; }
    check(iosRejected, 'reject iOS devices');
    check((await manager.start('offline', {}))['status'] == 'failed', 'unauthorized device returns failure');
    check((await manager.start('old-android', {'audio': true}))['status'] == 'failed', 'audio rejects Android below 11');
    await Future.wait([manager.start('phone-a', {}), manager.start('phone-a', {})]);
    final original = manager.sessions['phone-a']!;
    final pid = original.process!.pid;
    await manager.start('phone-a', {});
    check(manager.sessions['phone-a']!.process!.pid == pid, 'concurrent and repeated starts reuse process');
    await manager.start('phone-b', {'control': false});
    await Future<void>.delayed(const Duration(milliseconds: 100));
    check(original.status == 'running', 'render-ready log marks session running');
    await manager.stop('phone-a');
    check(original.status == 'stopped' && manager.sessions['phone-b']!.status == 'running', 'stop isolates devices');
    final starting = manager.start('cancel-start', {});
    final stopping = manager.stop('cancel-start');
    await Future.wait([starting, stopping]);
    check(manager.sessions['cancel-start']!.process == null && manager.sessions['cancel-start']!.status == 'stopped', 'stop during startup prevents launch');
    await manager.start('fail', {});
    await manager.start('manual-close', {});
    await Future<void>.delayed(const Duration(milliseconds: 150));
    check(manager.sessions['fail']!.status == 'failed' && manager.sessions['fail']!.logs.any((line) => line.contains('encoder failed')), 'failed process preserves diagnostic logs');
    check(manager.sessions['manual-close']!.status == 'stopped', 'manual window close updates state');
    for (var i = 0; i < 200; i++) { original.log('line $i'); }
    check(original.logs.length == 120, 'logs are bounded');
    await manager.start('buffered', {});
    await Future<void>.delayed(const Duration(milliseconds: 2200));
    check(manager.sessions['buffered']!.status == 'running', 'buffered native logs do not leave a live process stuck starting');
    await manager.close();
    check(manager.sessions.values.every((session) => ['stopped', 'failed'].contains(session.status)), 'service shutdown stops all owned sessions');
  } finally {
    await manager.close();
    await temporary.delete(recursive: true);
  }
}
