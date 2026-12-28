import 'dart:convert';
import 'dart:io';
import '../bin/android_artifacts.dart';

void check(bool value, String name) {
  if (!value) throw StateError(name);
  stdout.writeln('PASS $name');
}

Future<void> main(List<String> arguments) async {
  if (arguments.length != 1) throw ArgumentError('传入 android_features_test.dart --fixtures 输出的目录');
  final fixtures = Directory(arguments.single);
  final temp = await Directory.systemTemp.createTemp('artifact-integration-');
  final script = File('${temp.path}/adb');
  await script.writeAsString('''#!/bin/sh
root='${temp.path}'
case "\$3" in
  shell)
    if [ "\$4" = pm ]; then
      if [ -f "\$root/current.apk" ]; then echo "package:\$root/current.apk"; fi
    else
      if [ -f "\$root/changed" ]; then echo 'versionCode=3 versionName=3.0'; else echo 'versionCode=2 versionName=2.0'; fi
    fi ;;
  pull) cp "\$4" "\$5" ;;
  install)
    for arg do last="\$arg"; done
    cp "\$last" "\$root/current.apk"
    echo Success ;;
  *) exit 1 ;;
esac
''');
  await Process.run('/bin/chmod', ['+x', script.path]);
  var adbCalls = 0;
  final manager = AndroidArtifacts(() async { adbCalls++; return script.path; });
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((request) async {
    try {
      final result = await manager.prepare(request, 'mock-device', compareOnly: request.uri.path == '/inspect');
      request.response.headers.contentType = ContentType.json;
      request.response.write(jsonEncode(result));
    } catch (error) {
      request.response.statusCode = 400;
      request.response.write(jsonEncode({'error': error.toString()}));
    } finally { await request.response.close(); }
  });
  final client = HttpClient();
  Future<Map<String, dynamic>> prepare(String name, {bool compareOnly = false}) async {
    final request = await client.postUrl(Uri.parse('http://127.0.0.1:${server.port}/${compareOnly ? 'inspect' : 'prepare'}'));
    request.headers.set('x-file-name', Uri.encodeComponent(name));
    await request.addStream(File('${fixtures.path}/$name').openRead());
    final response = await request.close();
    final data = jsonDecode(await utf8.decoder.bind(response).join()) as Map<String, dynamic>;
    if (response.statusCode != 200) throw StateError(data.toString());
    return data;
  }
  try {
    final inspected = await prepare('test.apk', compareOnly: true);
    check(adbCalls == 0 && !inspected.containsKey('token') && !inspected.containsKey('installed'), 'standalone comparison never calls ADB or retains install tokens');
    check(inspected['targetSdk'] == '35' && inspected['sizeBytes'] is int && inspected['permissions'] is List && inspected['abis'] is List, 'standalone metadata includes SDK, size, permissions and architectures');
    check(inspected['minSdk'] == '23' && inspected['label'] == 'Device Center Test', 'modern aapt2 minSdkVersion and application label are parsed');
    check(RegExp(r'^[a-f0-9]{64}$').hasMatch(inspected['sha256'] as String? ?? ''), 'standalone comparison hashes the APK contents');
    final first = await prepare('test.apk');
    check(first['comparison'] == 'new' && first['packageName'] == 'com.devicecenter.smoketest', 'uploaded APK preview extracts package and new-install state');
    var wrongTarget = false;
    try { await manager.install('another-device', {'token': first['token']}); } catch (_) { wrongTarget = true; }
    check(wrongTarget, 'preview token cannot install on a different device');
    final installed = await manager.install('mock-device', {'token': first['token'], 'replace': true});
    check(installed['success'] == true, 'confirmed APK installation invokes target device');
    await manager.discard('mock-device', first['token'] as String);
    final bundle = await prepare('test.aab');
    check(bundle['sourceType'] == 'aab' && bundle['comparison'] == 'same' && bundle['signatureMatch'] == true, 'AAB converts to signed APK and compares installed version and signature');
    var replaceRequired = false;
    try { await manager.install('mock-device', {'token': bundle['token'], 'replace': false}); } catch (_) { replaceRequired = true; }
    check(replaceRequired, 'replacement requires explicit choice');
    check((await manager.install('mock-device', {'token': bundle['token'], 'replace': true}))['success'] == true, 'AAB generated APK installation succeeds');
    await File('${temp.path}/changed').writeAsString('changed');
    var changed = false;
    try { await manager.install('mock-device', {'token': bundle['token'], 'replace': true}); } catch (_) { changed = true; }
    check(changed, 'installed version changes require a new preview');
    final downgrade = await prepare('test.apk');
    check(downgrade['comparison'] == 'downgrade', 'lower version is identified');
    var blocked = false;
    try { await manager.install('mock-device', {'token': downgrade['token'], 'replace': true}); } catch (_) { blocked = true; }
    check(blocked, 'downgrade blocked without explicit consent');
    check((await manager.install('mock-device', {'token': downgrade['token'], 'replace': true, 'allowDowngrade': true}))['success'] == true, 'explicit downgrade reaches installer');
  } finally {
    client.close(force: true);
    await server.close(force: true);
    await manager.close();
    await temp.delete(recursive: true);
  }
}
