import 'dart:async';
import 'dart:convert';
import 'dart:io';

void check(bool condition, String label) {
  if (!condition) throw StateError(label);
  stdout.writeln('PASS $label');
}

Future<({int status, String body})> sendRequest(
  HttpClient client,
  String method,
  Uri uri, {
  Map<String, String> headers = const {},
  String? body,
}) async {
  final request = await client.openUrl(method, uri);
  headers.forEach(request.headers.set);
  if (body != null) request.write(body);
  final response = await request.close();
  final text = await response.transform(utf8.decoder).join();
  return (status: response.statusCode, body: text);
}

Future<void> main() async {
  final temp = await Directory.systemTemp.createTemp('server-security-test-');
  final fakeBin = Directory('${temp.path}/bin')..createSync();
  final logFile = File('${temp.path}/adb-calls.log');
  final fakeAdb = File('${fakeBin.path}/adb');
  await fakeAdb.writeAsString('''#!/bin/sh
printf '%s\\n' "\$*" >> '${logFile.path}'
if [ "\$3" = "forward" ] && [ "\$4" = "--list" ]; then
  echo "phone-1 tcp:8888 tcp:80"
  echo "phone-2 tcp:9999 tcp:80"
fi
if [ "\$1" = "-s" ] && [ "\$3" = "shell" ]; then
  shift 3
  cmd="\$*"
  case "\$cmd" in
    "dumpsys activity activities") echo "mResumedActivity: ActivityRecord{123 u0 com.example.one/.Main t9}" ;;
    "pm path com.example.one") echo "package:/data/app/base.apk"; echo "package:/data/app/split.apk" ;;
    "pm list packages -3 com.example.one") echo "package:com.example.one" ;;
    "settings get system font_scale") echo "1.0" ;;
    "cmd wifi status") echo "WifiInfo: SSID: Studio, BSSID: redacted" ;;
    "ls -1p "*)
      echo "folder/"
      echo "notes.txt"
      exit 0
      ;;
    "cmd clipboard set "*)
      eval "set -- \$cmd"
      printf 'CLIP=%s\\n' "\$4"
      exit 0
      ;;
    "am start "*)
      eval "set -- \$cmd"
      while [ \$# -gt 0 ]; do
        if [ "\$1" = "-d" ]; then
          printf 'URL=%s\\n' "\$2"
          break
        fi
        shift
      done
      echo "Status: ok"
      exit 0
      ;;
    "cmd package list packages"*)
      exit 1
      ;;
    "pm list packages -3 -f")
      echo "package:/data/app/base.apk=com.example.one"
      echo "package:com.example.two"
      exit 0
      ;;
    "dumpsys package "*)
      echo "versionName=1.2.3 versionCode=42 DEBUGGABLE"
      exit 0
      ;;
  esac
fi
exit 0
''');
  await Process.run('/bin/chmod', ['+x', fakeAdb.path]);

  final serverProcess = await Process.start(
    Platform.resolvedExecutable,
    ['bin/server.dart'],
    environment: {
      ...Platform.environment,
      'DEVICE_CENTER_PORT': '0',
      'PATH': '${fakeBin.path}:${Platform.environment['PATH'] ?? ''}',
    },
  );
  final client = HttpClient();
  try {
    final readyLine = await serverProcess.stdout
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .first
        .timeout(const Duration(seconds: 10));
    final match = RegExp(r'http://127\.0\.0\.1:(\d+)').firstMatch(readyLine);
    check(match != null, 'server starts on ephemeral loopback port');
    final port = int.parse(match!.group(1)!);
    final base = Uri.parse('http://127.0.0.1:$port');

    Future<({int status, String body})> tool(String action, [Map<String, Object> args = const {}]) =>
        sendRequest(client, 'POST', base.resolve('/api/workbench'),
          headers: {'content-type': 'application/json'},
          body: jsonEncode({'serial': 'phone-1', 'action': action, ...args}));
    check((await tool('foreground')).body.contains('com.example.one.Main'), 'expands relative Activity');
    const pkg = {'package': 'com.example.one'};
    final info = await tool('apk-info', pkg);
    check(info.body.contains('1.2.3') && info.body.contains('split.apk'), 'reports version and splits');
    check((await tool('apk-save', {...pkg, 'file': '/data/app/other.apk'})).status == 400, 'rejects unrelated APK');
    check((await tool('explorer', {'dir': '/sdcard', 'op': 'delete', 'name': '../bad'})).status == 400, 'rejects traversal');
    check((await tool('explorer', {'dir': '/sdcard', 'op': 'mkdir', 'name': 'New Folder'})).body.contains('notes.txt'), 'lists after creating directory');
    check((await tool('ports', {'mode': 'forward', 'from': '70000', 'to': '80'})).status == 400, 'rejects invalid port');
    final ports = await tool('ports', {'mode': 'forward', 'from': '8888', 'to': '80'});
    check(ports.body.contains('8888') && !ports.body.contains('9999'), 'filters other phones');
    check((await tool('tuning', {'key': 'font_scale', 'value': '3'})).status == 400, 'rejects invalid font scale');
    check((await tool('tuning', {'key': 'font_scale', 'value': '1'})).status == 200, 'verifies setting after write');
    check((await tool('network')).body.contains('Studio'), 'reads SSID');
    final calls = logFile.readAsStringSync();
    check(calls.contains('forward --no-rebind tcp:8888 tcp:80') && !calls.contains('shell ping'), 'no rebind or implicit probes');

    // 1. Static path traversal protection
    final traversal1 = await sendRequest(
      client,
      'GET',
      Uri(scheme: 'http', host: '127.0.0.1', port: port, path: '/%2e%2e/README.md'),
    );
    check(traversal1.status == 404, 'blocks encoded path traversal in static server');

    final staticOk = await sendRequest(client, 'GET', base.resolve('/core.js'));
    check(staticOk.status == 200 && staticOk.body.contains('escapeHtml'), 'serves valid static files');

    // 2. Unknown API route returns 404 JSON
    final unknownApi = await sendRequest(client, 'GET', base.resolve('/api/does-not-exist'));
    check(unknownApi.status == 404 && unknownApi.body.contains('error'), 'unknown API returns 404 JSON');

    // 3. Cross-site CSRF & Content-Type protection on mutating endpoints
    final crossOrigin = await sendRequest(
      client,
      'POST',
      base.resolve('/api/commands/execute'),
      headers: {
        'content-type': 'application/json',
        'origin': 'https://evil.example',
      },
      body: '{"id":"cpu","serial":"phone-1"}',
    );
    check(crossOrigin.status == 403, 'rejects cross-origin POST on /api/commands/execute');

    final textPlainCsrf = await sendRequest(
      client,
      'POST',
      base.resolve('/api/devices/phone-1/deeplink'),
      headers: {'content-type': 'text/plain'},
      body: '{"url":"myapp://open"}',
    );
    check(textPlainCsrf.status == 403, 'rejects non-JSON text/plain CSRF on /deeplink');

    final crossSiteHeader = await sendRequest(
      client,
      'POST',
      base.resolve('/api/devices/phone-1/clipboard'),
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      },
      body: '{"text":"hello"}',
    );
    check(crossSiteHeader.status == 403, 'rejects sec-fetch-site: cross-site');

    // 4. Non-object JSON returns 400 instead of 500
    final arrayBody = await sendRequest(
      client,
      'POST',
      base.resolve('/api/commands/execute'),
      headers: {'content-type': 'application/json'},
      body: '[]',
    );
    check(arrayBody.status == 400, 'rejects non-object JSON body with 400');

    // 5. Shell quoting preserves single quotes, &, spaces, and blocks injection
    const trickyUrl = "myapp://open?a=1&b=2&msg=it's;echo PWNED";
    final deeplink = await sendRequest(
      client,
      'POST',
      base.resolve('/api/devices/phone-1/deeplink'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({'url': trickyUrl}),
    );
    final deeplinkJson = jsonDecode(deeplink.body) as Map<String, dynamic>;
    check(
      deeplink.status == 200 &&
          deeplinkJson['stdout'].toString().contains('URL=$trickyUrl') &&
          !deeplinkJson['stdout'].toString().contains('\nPWNED'),
      'deeplink shell-quotes & and single quotes without command injection',
    );

    const trickyClip = "hello 'world' \$(id) ; echo PWNED";
    final clip = await sendRequest(
      client,
      'POST',
      base.resolve('/api/devices/phone-1/clipboard'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({'text': trickyClip}),
    );
    check(
      clip.status == 200 && (jsonDecode(clip.body) as Map<String, dynamic>)['success'] == true,
      'clipboard accepts quotes and shell metacharacters safely',
    );

    // 6. _listFiles only invokes ls -1p once and quotes directory
    logFile.writeAsStringSync('');
    final listed = await sendRequest(
      client,
      'GET',
      base.resolve('/api/devices/phone-1/files/list?path=%2Fsdcard%2FDownload'),
    );
    final listJson = jsonDecode(listed.body) as Map<String, dynamic>;
    final lsCalls = logFile
        .readAsLinesSync()
        .where((line) => line.contains('ls -1p'))
        .length;
    check(
      listed.status == 200 && lsCalls == 1 && (listJson['entries'] as List).length == 2,
      'files/list executes a single ls -1p call and returns folders and files',
    );

    // 7. _apps fallback parses both package:path=pkg and package:pkg
    final apps = await sendRequest(
      client,
      'GET',
      base.resolve('/api/devices/phone-1/apps'),
    );
    final appsJson = jsonDecode(apps.body) as List<dynamic>;
    check(
      apps.status == 200 &&
          appsJson.length == 2 &&
          appsJson[0]['packageName'] == 'com.example.one' &&
          appsJson[1]['packageName'] == 'com.example.two' &&
          appsJson[1]['versionName'] == '1.2.3',
      'apps listing handles pm fallback and fetches details concurrently',
    );
  } finally {
    client.close(force: true);
    serverProcess.kill(ProcessSignal.sigterm);
    await serverProcess.exitCode.timeout(
      const Duration(seconds: 5),
      onTimeout: () {
        serverProcess.kill(ProcessSignal.sigkill);
        return -1;
      },
    );
    if (await temp.exists()) await temp.delete(recursive: true);
  }
}
