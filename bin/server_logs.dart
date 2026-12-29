part of 'server.dart';

final _logcatThreadtimePattern = RegExp(
  r'^\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+(\d+)\s+\d+\s+([VDIWEF])\s+([^:]+):\s?(.*)$',
);
final _logcatCrashScopePattern = RegExp(
  r'FATAL EXCEPTION|AndroidRuntime|Fatal signal|SIG(?:SEGV|ABRT|BUS|ILL|FPE)|OutOfMemoryError|FlutterError',
  caseSensitive: false,
);
final _logcatFlutterScopePattern = RegExp(
  r'flutter|dartvm|fluttererror|dart[_ ]?error|platformexception|missingpluginexception|lateinitializationerror|setstate\(\) called after dispose|unhandled exception|exception',
  caseSensitive: false,
);
final _logcatFlutterNoisePattern = RegExp(
  r'choreographer|openglrenderer|gralloc|hwcomposer|surfaceflinger|satellitecontroller|telephony|adbd',
  caseSensitive: false,
);

Future<void> _streamLogcat(HttpRequest request, String serial) async {
  if (_isIosSimulator(serial)) return _streamIosLogs(request, serial);
  _validateSerial(serial);
  // Older browser tabs did not send a scope; keep them working as device logs.
  final scope = request.uri.queryParameters['scope'] ?? 'all';
  final packageName = request.uri.queryParameters['package'];
  if (!const {'all', 'app', 'flutter', 'crash'}.contains(scope)) {
    throw ArgumentError('Logcat 范围无效');
  }
  if ((scope == 'app' || scope == 'flutter') &&
      (packageName == null || packageName.isEmpty)) {
    throw ArgumentError('请选择需要过滤的应用');
  }
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final adb = await _requireAdb();
  final pids = <String>{};
  final reduceNoise = request.uri.queryParameters['reduceNoise'] == 'true';
  Timer? pidTimer;
  var closed = false;
  var writeChain = Future<void>.value();

  Future<void> writeSse(String payload) {
    writeChain = writeChain.then((_) async {
      if (closed) return;
      request.response.write(payload);
      await request.response.flush();
    });
    return writeChain;
  }

  Future<void> refreshPids({bool announce = false}) async {
    if (closed || packageName == null || packageName.isEmpty) return;
    try {
      final result = await _run(adb, [
        '-s',
        serial,
        'shell',
        'ps',
        '-A',
        '-o',
        'PID,NAME',
      ]);
      if (closed || result.exitCode != 0) return;
      final packagePattern = RegExp('^${RegExp.escape(packageName)}(?::.*)?\$');
      final found = <String>{};
      for (final line in (result.stdout as String).split('\n')) {
        final match = RegExp(r'^\s*(\d+)\s+(\S+)\s*$').firstMatch(line);
        if (match != null && packagePattern.hasMatch(match.group(2)!))
          found.add(match.group(1)!);
      }
      if (found.isEmpty) {
        final fallback = await _run(adb, [
          '-s',
          serial,
          'shell',
          'pidof',
          packageName,
        ]);
        if (fallback.exitCode == 0)
          found.addAll(
            RegExp(r'\d+')
                .allMatches(fallback.stdout as String)
                .map((item) => item.group(0)!),
          );
      }
      if (closed) return;
      if (announce || !_sameStringSet(pids, found)) {
        final previous = pids.toList()..sort();
        pids
          ..clear()
          ..addAll(found);
        await writeSse(
          'event: meta\ndata: ${jsonEncode({'pids': pids.toList()..sort(), 'previousPids': previous, 'packageName': packageName, 'rebound': true})}\n\n',
        );
      }
    } catch (_) {
      // A disconnected device or closed browser ends the surrounding stream.
    }
  }

  final Process process;
  try {
    process = await Process.start(adb, [
      '-s',
      serial,
      'logcat',
      '-T',
      '200',
      '-v',
      'threadtime',
    ], runInShell: false);
  } on ProcessException catch (error) {
    throw StateError(formatProcessError(error, toolName: 'adb'));
  }
  unawaited(process.stderr.drain<void>());

  request.response.headers.contentType = ContentType(
    'text',
    'event-stream',
    charset: 'utf-8',
  );
  request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-cache');
  request.response.headers.set(HttpHeaders.connectionHeader, 'keep-alive');
  try {
    if (scope == 'app' || scope == 'flutter') {
      // Send a state event before the potentially slow `ps` call, so the UI can
      // immediately distinguish "waiting for app" from a stalled SSE connection.
      await writeSse(
        'event: meta\ndata: ${jsonEncode({'pids': const <String>[], 'packageName': packageName, 'rebound': false})}\n\n',
      );
      await refreshPids();
      pidTimer = Timer.periodic(const Duration(seconds: 2), (_) {
        unawaited(refreshPids());
      });
    }
    await for (final line
        in process.stdout
            .transform(const Utf8Decoder(allowMalformed: true))
            .transform(const LineSplitter())) {
      if (!_matchesLogScope(
        line,
        scope,
        pids,
        reduceFlutterNoise: reduceNoise,
      ))
        continue;
      await writeSse('data: ${jsonEncode(line)}\n\n');
    }
  } catch (_) {
    // Client disconnects end the stream.
  } finally {
    closed = true;
    pidTimer?.cancel();
    process.kill();
    try {
      await writeChain.catchError((_) {});
      await request.response.close();
    } catch (_) {}
  }
}

Future<void> _streamIosLogs(HttpRequest request, String serial) async {
  final udid = _iosUdid(serial);
  final scope = request.uri.queryParameters['scope'] ?? 'all';
  final bundleId = request.uri.queryParameters['package'];
  if (!const {'all', 'app', 'flutter', 'crash'}.contains(scope)) {
    throw ArgumentError('日志范围无效');
  }
  String? executable;
  if ((scope == 'app' || scope == 'flutter') &&
      bundleId != null &&
      bundleId.isNotEmpty) {
    _validatePackageName(bundleId);
    final apps = await _iosApps(serial);
    final app = apps
        .where((item) => item['packageName'] == bundleId)
        .firstOrNull;
    executable = app?['executable'] as String?;
  }
  if ((scope == 'app' || scope == 'flutter') &&
      (executable == null || executable.isEmpty)) {
    throw ArgumentError('请选择有效的目标应用');
  }
  final arguments = <String>[
    'simctl',
    'spawn',
    udid,
    'log',
    'stream',
    '--style',
    'compact',
    '--level',
    scope == 'app' || scope == 'flutter' ? 'debug' : 'info',
    if (scope == 'crash') ...[
      '--predicate',
      'messageType == error OR messageType == fault',
    ],
    if (executable != null) ...[
      '--predicate',
      'process == ${_predicateQuote(executable)}',
    ],
  ];
  final Process process;
  try {
    process = await Process.start(
      '/usr/bin/xcrun',
      arguments,
      runInShell: false,
    );
  } on ProcessException catch (error) {
    throw StateError(formatProcessError(error, toolName: 'xcrun simctl'));
  }
  unawaited(process.stderr.drain<void>());
  request.response.headers.contentType = ContentType(
    'text',
    'event-stream',
    charset: 'utf-8',
  );
  request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-cache');
  request.response.headers.set(HttpHeaders.connectionHeader, 'keep-alive');
  final iosFlutterPattern = RegExp(
    r'flutter|dart|exception|error',
    caseSensitive: false,
  );
  try {
    request.response.write(
      'event: meta\ndata: ${jsonEncode({'pids': const <String>[], 'packageName': bundleId ?? '', 'platform': 'ios', 'rebound': false})}\n\n',
    );
    await request.response.flush();
    await for (final line
        in process.stdout
            .transform(const Utf8Decoder(allowMalformed: true))
            .transform(const LineSplitter())) {
      if (scope == 'flutter' && !iosFlutterPattern.hasMatch(line)) continue;
      request.response.write('data: ${jsonEncode(line)}\n\n');
      await request.response.flush();
    }
  } catch (_) {
    // Closing the browser tab terminates the child process below.
  } finally {
    process.kill();
    try {
      await request.response.close();
    } catch (_) {}
  }
}

String _predicateQuote(String value) =>
    '"${value.replaceAll(r'\', r'\\').replaceAll('"', r'\"')}"';

bool _sameStringSet(Set<String> left, Set<String> right) =>
    left.length == right.length && left.containsAll(right);

Future<Map<String, Object>> _crashRecovery(
  HttpRequest request,
  String serial,
) async {
  _validateSerial(serial);
  if (_isIosSimulator(serial)) {
    throw UnsupportedError('崩溃恢复当前仅支持 Android');
  }
  final limit =
      int.tryParse(request.uri.queryParameters['limit'] ?? '') ?? 1000;
  if (limit < 100 || limit > 10000)
    throw ArgumentError('日志行数需在 100 到 10000 之间');
  final packageName = request.uri.queryParameters['package'];
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final adb = await _requireAdb();
  Future<String> run(List<String> arguments) async =>
      (await _run(adb, [
            '-s',
            serial,
            ...arguments,
          ], timeout: const Duration(seconds: 25))).stdout
          as String;
  final results = await Future.wait([
    run([
      'logcat',
      '-d',
      '-t',
      '$limit',
      '-b',
      'main',
      '-b',
      'system',
      '-b',
      'crash',
      '-v',
      'threadtime',
    ]),
    run([
      'logcat',
      '-d',
      '-t',
      '$limit',
      '-b',
      'crash',
      '-v',
      'threadtime',
    ]),
    packageName == null || packageName.isEmpty
        ? Future.value('未选择应用，无法读取该应用的历史退出原因。')
        : run(['shell', 'dumpsys', 'activity', 'exit-info', packageName]),
  ]);
  final raw = results[0];
  final crashBuffer = results[1];
  final exitInfo = results[2];
  final lines = raw.split('\n');
  String filter(String expression) =>
      lines.where(RegExp(expression, caseSensitive: false).hasMatch).join('\n');
  String evidence(String expression) {
    final pattern = RegExp(expression, caseSensitive: false);
    final output = <String>[];
    for (var index = 0; index < lines.length; index++) {
      if (!pattern.hasMatch(lines[index])) continue;
      output.addAll(
        lines.sublist(
          (index - 12).clamp(0, lines.length),
          (index + 35).clamp(0, lines.length),
        ),
      );
      output.add('');
    }
    return output.join('\n');
  }

  final java = filter(r'FATAL EXCEPTION|AndroidRuntime');
  final native = filter(
    r'Fatal signal|SIG(?:SEGV|ABRT|BUS|ILL|FPE)|tombstone|tombstoned',
  );
  final anr = filter(r'ANR in|ActivityManager.*ANR|InputDispatcher');
  final oom = filter(r'OutOfMemoryError');
  final warning = filter(r'\sW\s+[^:]+:\s+.*(?:exception|error)');
  final exitEvents = <Map<String, Object?>>[];
  final exitPattern = RegExp(
    r'ApplicationExitInfo #(\d+):\s+timestamp=([^\s]+)\s+pid=(\d+).*?\s+process=(.+?)\s+reason=(\d+) \(([^)]+)\)(.*?)(?=\s+ApplicationExitInfo|\z)',
    dotAll: true,
  );
  for (final match in exitPattern.allMatches(exitInfo)) {
    final process = match.group(4)!.trim();
    final details = match.group(7)!;
    exitEvents.add({
      'index': int.parse(match.group(1)!),
      'timestamp': match.group(2),
      'pid': match.group(3),
      'process': process,
      'reason': int.parse(match.group(5)!),
      'reasonLabel': match.group(6),
      'isMainProcess': process == packageName,
      'hasAnr': details.contains('anrInfo=AnrInfo'),
    });
  }
  final appCrashes = exitEvents
      .where((event) => event['isMainProcess'] == true && event['reason'] == 4)
      .toList();
  final appAnrs = exitEvents
      .where(
        (event) => event['isMainProcess'] == true && event['hasAnr'] == true,
      )
      .toList();
  return {
    'limit': limit,
    'rawLogcat': raw,
    'exitInfo': exitInfo,
    'crashBuffer': crashBuffer,
    'anrClues': anr,
    'tombstoneClues': filter(
      r'tombstone|tombstoned|Fatal signal|backtrace|DEBUG\s+:',
    ),
    'diagnosis': {
      'java': java,
      'native': native,
      'anr': anr,
      'oom': oom,
      'warning': warning,
      'criticalCount':
          [java, native, anr, oom].where((item) => item.isNotEmpty).length +
          (appCrashes.isEmpty ? 0 : 1) +
          (appAnrs.isEmpty ? 0 : 1),
      'evidence': evidence(
        r'FATAL EXCEPTION|AndroidRuntime|Fatal signal|SIG(?:SEGV|ABRT|BUS|ILL|FPE)|ANR in|OutOfMemoryError',
      ),
    },
    'exitDiagnosis': {
      'events': exitEvents,
      'appCrashes': appCrashes,
      'appAnrs': appAnrs,
    },
  };
}

bool _matchesLogScope(
  String line,
  String scope,
  Set<String> pids, {
  bool reduceFlutterNoise = false,
}) {
  if (scope == 'all') return true;
  final match = _logcatThreadtimePattern.firstMatch(line);
  final pid = match?.group(1);
  final tag = match?.group(3) ?? '';
  final message = match?.group(4) ?? line;
  if (scope == 'crash') {
    return _logcatCrashScopePattern.hasMatch('$tag $message');
  }
  if (pid == null || !pids.contains(pid)) return false;
  if (scope == 'app') return true;
  final content = '$tag $message';
  if (!_logcatFlutterScopePattern.hasMatch(content)) return false;
  return !reduceFlutterNoise || !_logcatFlutterNoisePattern.hasMatch(content);
}

Future<Map<String, Object?>> _logcatSnapshot(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final packageName = body['packageName'] as String?;
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final requested = body['limit'];
  final limit = requested is num ? requested.toInt() : 1000;
  if (limit < 100 || limit > 5000) throw ArgumentError('快照行数需在 100 到 5000 之间');
  final adb = await _requireAdb();
  Future<String> run(List<String> args) async =>
      (await _run(adb, [
            '-s',
            serial,
            ...args,
          ], timeout: const Duration(seconds: 20))).stdout
          as String;
  final results = await Future.wait([
    run([
      'logcat',
      '-d',
      '-t',
      '$limit',
      '-b',
      'main',
      '-b',
      'system',
      '-b',
      'crash',
      '-v',
      'threadtime',
    ]),
    run(['shell', 'dumpsys', 'window', 'windows']),
    packageName == null || packageName.isEmpty
        ? Future.value('')
        : run(['shell', 'pidof', packageName]),
    packageName == null || packageName.isEmpty
        ? Future.value('')
        : run(['shell', 'dumpsys', 'meminfo', packageName]),
  ]);
  return {
    'createdAt': DateTime.now().toIso8601String(),
    'serial': serial,
    'packageName': packageName ?? '',
    'limit': limit,
    'rawLogcat': results[0],
    'focusedWindow': results[1],
    'pids': results[2],
    'memory': results[3],
  };
}

