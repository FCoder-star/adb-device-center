import 'dart:convert';
import 'dart:io';
import '../bin/test_workflow.dart';
import '../bin/incident_report.dart';

void check(bool value, String name) {
  if (!value) throw StateError(name);
  stdout.writeln('PASS $name');
}
Future<void> main() async {
  final temp = await Directory.systemTemp.createTemp('workflow-test-');
  final script = File('${temp.path}/adb');
  await script.writeAsString('''#!/bin/sh
printf '%s\\n' "\$*" >> '${temp.path}/calls'
case "\$*" in
 *'list packages -3'*) echo "package:com.example.test" ;;
 *'force-stop'*) exit 0 ;;
 *'pm clear'*) if [ -f '${temp.path}/fail-clear' ]; then echo Failed; else echo Success; fi ;;
 *'monkey'*) echo 'Events injected: 1' ;;
 *'date '*) echo '09-21 12:30:00.000' ;;
 *'logcat'*) echo '09-21 12:30:01.000 100 100 I Test: first'; echo '09-21 12:30:02.000 200 200 I Test: restarted'; exec sleep 30 ;;
 *'screencap'*) echo unavailable >&2; exit 1 ;;
 *'dumpsys package'*) echo 'versionCode=1 versionName=1.0' ;;
 *) echo test ;;
esac
''');
  await Process.run('/bin/chmod', ['+x', script.path]);
  final workflow = TestWorkflow(() async => script.path);
  try {
    var denied = false;
    try { await workflow.reset('phone', 'com.example.test', false); } catch (_) { denied = true; }
    check(denied && !File('${temp.path}/calls').existsSync(), 'reset without confirmation never executes ADB');
    final reset = await workflow.reset('phone', 'com.example.test', true);
    check(reset['success'] == true && (reset['steps'] as List).length == 3, 'reset stops, clears, then launches');
    final calls = await File('${temp.path}/calls').readAsString();
    check(calls.indexOf('force-stop') < calls.indexOf('pm clear') && calls.indexOf('pm clear') < calls.indexOf('monkey'), 'reset operations run in order');
    await File('${temp.path}/fail-clear').writeAsString('fail');
    final failure = await workflow.reset('phone', 'com.example.test', true);
    check(failure['success'] == false && (failure['steps'] as List).length == 2, 'failed data clear prevents relaunch');
    var systemRejected = false;
    try { await workflow.reset('phone', 'com.android.system', true); } catch (_) { systemRejected = true; }
    check(systemRejected, 'non-user packages are rejected');
    final record = await workflow.start('phone', 'com.example.test');
    await Future<void>.delayed(const Duration(milliseconds: 100));
    var duplicate = false;
    try { await workflow.start('phone', null); } catch (_) { duplicate = true; }
    check(duplicate, 'duplicate start cannot replace existing recording');
    await record.stop();
    final logs = await record.file.readAsString();
    check(logs.contains('first') && logs.contains('restarted'), 'continuous logging retains events across process IDs');
    check(record.endedAt != null && record.package == 'com.example.test', 'record pins application and end time');
    final report = await captureIncident(script.path, record.serial, record.package, 'test', recordedLog: record.file, reproduction: record.toJson());
    try {
      check(await File('${report.directory.path}/logcat.txt').readAsString() == logs, 'export uses recorded interval rather than recent buffer');
      final manifest = jsonDecode(await File('${report.directory.path}/manifest.json').readAsString());
      check(manifest['reproduction']['startedAt'] == record.startedAt && manifest['partial'] == true, 'manifest retains interval and partial screenshot failure');
      check(record.file.existsSync(), 'record remains available for export retries');
    } finally { await report.directory.delete(recursive: true); }
    await workflow.discard('phone');
    check(!record.directory.existsSync() && workflow.recordings.isEmpty, 'discard cleans recording data');
  } finally { await workflow.close(); await temp.delete(recursive: true); }
}
