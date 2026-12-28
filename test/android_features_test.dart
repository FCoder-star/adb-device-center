import 'dart:convert';
import 'dart:io';
import '../bin/android_artifacts.dart';
import '../bin/incident_report.dart';

void check(bool condition, String message) {
  if (!condition) throw StateError(message);
  stdout.writeln('PASS $message');
}

Future<void> main(List<String> arguments) async {
  final temp = await Directory.systemTemp.createTemp('device-center-features-');
  try {
    final parsed = parseApkBadging("package: name='com.example.test' versionCode='12' versionName='1.2' versionCodeMajor='1'\napplication-label:'测试应用'\nsdkVersion:'23'\n");
    check(parsed['versionCode'] == '4294967308' && parsed['label'] == '测试应用', 'manifest supports Unicode and long version codes');
    check(compareApkVersions('10', null) == 'new' && compareApkVersions('10', '9') == 'upgrade' && compareApkVersions('10', '10') == 'same' && compareApkVersions('9', '10') == 'downgrade', 'all four version comparisons');
    var rejected = false;
    try { parseApkBadging('not an APK'); } catch (_) { rejected = true; }
    check(rejected, 'reject malformed APK metadata');
    final timeout = await artifactRun('/bin/sleep', ['30'], timeout: const Duration(milliseconds: 100));
    check(timeout.exitCode == 124, 'timed out subprocess is terminated');
    final fakeAdb = File('${temp.path}/adb');
    await fakeAdb.writeAsString(r'''#!/bin/sh
case "$*" in
  *screencap*) echo screenshot-denied >&2; exit 1 ;;
  *logcat*) echo test-log ;;
  *meminfo*) echo 'TOTAL PSS: 42' ;;
  *'dumpsys package'*) echo 'versionCode=12 versionName=1.2' ;;
  *) echo '[ro.product.model]: [test-device]' ;;
esac
''');
    await Process.run('/bin/chmod', ['+x', fakeAdb.path]);
    final report = await captureIncident(fakeAdb.path, 'mock-phone', 'com.example.test', '复现说明');
    try {
      final manifest = jsonDecode(await File('${report.directory.path}/manifest.json').readAsString());
      check(manifest['partial'] == true && manifest['versionCode'] == '12', 'partial capture retains application version');
      check((manifest['entries'] as List).any((entry) => entry['file'] == 'screenshot.png' && entry['status'] == 'failed'), 'screenshot failure is explicit');
      final integrity = await artifactRun('/usr/bin/unzip', ['-t', report.file.path]);
      check(integrity.exitCode == 0, 'partial capture produces valid ZIP');
    } finally { await report.directory.delete(recursive: true); }
    if (arguments.contains('--fixtures')) {
      final root = '${Platform.environment['HOME']}/Library/Android/sdk';
      final manifest = File('${temp.path}/AndroidManifest.xml');
      await manifest.writeAsString('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.devicecenter.smoketest" android:versionCode="2" android:versionName="2.0"><uses-sdk android:minSdkVersion="23" android:targetSdkVersion="35"/><application android:label="Device Center Test" android:debuggable="true" android:hasCode="false"/></manifest>');
      final aapt = await androidBuildTool('aapt2');
      final signer = await androidBuildTool('apksigner');
      final linked = await artifactRun(aapt, ['link', '-I', '$root/platforms/android-35/android.jar', '--manifest', manifest.path, '-o', '${temp.path}/test.apk']);
      check(linked.exitCode == 0, 'generate isolated test APK');
      final signed = await artifactRun(signer, ['sign', '--ks', '${Platform.environment['HOME']}/.android/debug.keystore', '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '${temp.path}/test.apk']);
      check(signed.exitCode == 0, 'sign isolated test APK');
      final proto = await artifactRun(aapt, ['link', '--proto-format', '-I', '$root/platforms/android-35/android.jar', '--manifest', manifest.path, '-o', '${temp.path}/proto.apk']);
      check(proto.exitCode == 0, 'generate protocol buffer manifest');
      final module = Directory('${temp.path}/base');
      await Directory('${module.path}/manifest').create(recursive: true);
      final protoManifest = await artifactRun('/usr/bin/unzip', ['-p', '${temp.path}/proto.apk', 'AndroidManifest.xml'], binary: true);
      check(protoManifest.exitCode == 0, 'read AAB manifest');
      await File('${module.path}/manifest/AndroidManifest.xml').writeAsBytes(protoManifest.stdout as List<int>);
      final zipped = await artifactRun('/usr/bin/zip', ['-q', '-r', '${temp.path}/base.zip', 'manifest'], workingDirectory: module.path);
      check(zipped.exitCode == 0, 'prepare AAB module');
      {
        final built = await runBundletool(['build-bundle', '--modules=${temp.path}/base.zip', '--output=${temp.path}/test.aab'], timeout: const Duration(minutes: 2));
        check(built.exitCode == 0, 'generate isolated test AAB: ${built.stderr}');
      }
      stdout.writeln('FIXTURES=${temp.path}');
    }
  } finally { if (!arguments.contains('--fixtures')) await temp.delete(recursive: true); }
}
