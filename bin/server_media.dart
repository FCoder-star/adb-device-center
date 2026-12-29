part of 'server.dart';

class _ScreenRecording {
  _ScreenRecording(
    this.id,
    this.process,
    this.remotePath,
    this.localPath,
    this.mode,
    this.limitSeconds,
    this.startedAt,
  );
  final String id;
  final Process process;
  final String remotePath;
  final String localPath;
  final String mode;
  final int limitSeconds;
  final DateTime startedAt;
  DateTime? stoppedAt;
  bool finalizing = false;
  bool ready = false;
  String? error;
  Future<void>? finalization;
  Future<String>? stderrOutput;
  Timer? stopTimer;
}

Future<void> _closeRecordings() async {
  for (final recording in _recordings.values) {
    recording.stopTimer?.cancel();
    recording.process.kill(ProcessSignal.sigkill);
  }
  final localPaths = <String>{
    ..._recordings.values.map((r) => r.localPath),
    ..._recordingFiles.values.map((r) => r.localPath),
  };
  for (final path in localPaths) {
    try {
      final file = File(path);
      if (await file.exists()) await file.delete();
    } catch (_) {}
  }
  _recordings.clear();
  _recordingFiles.clear();
}

Future<Map<String, Object?>> _recordingStatus(String serial) async {
  _validateSerial(serial);
  final recording = _recordings[serial];
  if (recording == null) return {'state': 'idle'};
  final elapsedMs = (recording.stoppedAt ?? DateTime.now())
      .difference(recording.startedAt)
      .inMilliseconds
      .clamp(0, recording.limitSeconds * 1000);
  final timing = <String, Object>{
    'recordingId': recording.id,
    'mode': recording.mode,
    'limitSeconds': recording.limitSeconds,
    'startedAtMs': recording.startedAt.millisecondsSinceEpoch,
    'elapsedMs': elapsedMs,
  };
  if (recording.ready)
    return {
      'state': 'ready',
      ...timing,
      'downloadUrl':
          '/api/devices/${Uri.encodeComponent(serial)}/screen-recording/${recording.id}/download',
    };
  if (recording.error != null)
    return {'state': 'error', ...timing, 'error': recording.error};
  if (recording.finalizing) return {'state': 'finalizing', ...timing};
  return {'state': 'recording', ...timing};
}

Future<Map<String, Object?>> _startRecording(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final activeRecording = _recordings[serial];
  if (activeRecording != null &&
      !activeRecording.ready &&
      activeRecording.error == null) {
    throw StateError('该设备正在录制');
  }
  final mode = body['mode'] as String? ?? 'manual';
  final seconds = {'10': 10, '30': 30, 'manual': 180}[mode];
  if (seconds == null) throw ArgumentError('录制时长无效');
  final stamp = DateTime.now().millisecondsSinceEpoch;
  if (_isIosSimulator(serial)) {
    if (!(await _iosSimulatorDevices()).any(
      (device) => device['serial'] == serial,
    )) {
      throw StateError('请先启动 iOS Simulator');
    }
    final local =
        '${Directory.systemTemp.path}${Platform.pathSeparator}device-center-$stamp.mp4';
    final Process process;
    try {
      process = await Process.start('/usr/bin/script', [
        '-q',
        '/dev/null',
        await _simctlExecutable(),
        'io',
        _iosUdid(serial),
        'recordVideo',
        '--codec=h264',
        '--force',
        local,
      ], runInShell: false);
    } on ProcessException catch (error) {
      throw StateError(formatProcessError(error, toolName: 'iOS 录屏'));
    }
    final recording = _ScreenRecording(
      '$stamp',
      process,
      local,
      local,
      mode,
      seconds,
      DateTime.now(),
    );
    recording.stderrOutput = process.stderr
        .transform(const Utf8Decoder(allowMalformed: true))
        .join();
    unawaited(process.stdout.drain<void>());
    _recordings[serial] = recording;
    recording.stopTimer = Timer(Duration(seconds: seconds), () {
      if (!recording.ready && recording.error == null) {
        unawaited(
          _stopIosRecordingProcess(recording).catchError((Object error) {
            recording.error = error.toString();
          }),
        );
      }
    });
    unawaited(_ensureRecordingFinalized(serial, recording));
    return {
      'state': 'recording',
      'recordingId': recording.id,
      'mode': mode,
      'limitSeconds': seconds,
      'startedAtMs': recording.startedAt.millisecondsSinceEpoch,
      'elapsedMs': 0,
    };
  }
  final remoteDirectory = await _recordingDirectory(serial);
  final remote = '$remoteDirectory/adb-device-center-$stamp.mp4';
  final local =
      '${Directory.systemTemp.path}${Platform.pathSeparator}adb-device-center-$stamp.mp4';
  final Process process;
  try {
    process = await Process.start(await _requireAdb(), [
      '-s',
      serial,
      'shell',
      'screenrecord',
      '--time-limit',
      '$seconds',
      remote,
    ], runInShell: false);
  } on ProcessException catch (error) {
    throw StateError(formatProcessError(error, toolName: 'adb'));
  }
  final recording = _ScreenRecording(
    '$stamp',
    process,
    remote,
    local,
    mode,
    seconds,
    DateTime.now(),
  );
  recording.stderrOutput = process.stderr
      .transform(const Utf8Decoder(allowMalformed: true))
      .join();
  unawaited(process.stdout.drain<void>());
  _recordings[serial] = recording;
  unawaited(_ensureRecordingFinalized(serial, recording));
  return {
    'state': 'recording',
    'recordingId': recording.id,
    'mode': mode,
    'limitSeconds': seconds,
    'startedAtMs': recording.startedAt.millisecondsSinceEpoch,
    'elapsedMs': 0,
    'remoteDirectory': remoteDirectory,
  };
}

Future<String> _recordingDirectory(String serial) async {
  final adb = await _requireAdb();
  for (final directory in const [
    '/sdcard/Download',
    '/sdcard/DCIM',
    '/data/local/tmp',
  ]) {
    final result = await _run(adb, [
      '-s',
      serial,
      'shell',
      'test',
      '-w',
      directory,
    ]);
    if (result.exitCode == 0) return directory;
  }
  throw StateError('未找到可写入的录屏目录：已尝试 Download、DCIM 和 /data/local/tmp');
}

Future<void> _finalizeRecording(
  String serial,
  _ScreenRecording recording,
) async {
  await recording.process.exitCode;
  recording.stopTimer?.cancel();
  recording.stoppedAt ??= DateTime.now();
  recording.finalizing = true;
  if (_isIosSimulator(serial)) {
    final file = File(recording.localPath);
    if (file.existsSync() && file.lengthSync() > 0) {
      recording.ready = true;
      _recordingFiles['$serial:${recording.id}'] = recording;
    } else {
      final detail = (await recording.stderrOutput ?? '').trim();
      recording.error = detail.isEmpty ? 'iOS Simulator 录制文件为空或未生成' : detail;
    }
    recording.finalizing = false;
    return;
  }
  final pull = await _run(await _requireAdb(), [
    '-s',
    serial,
    'pull',
    recording.remotePath,
    recording.localPath,
  ], timeout: const Duration(seconds: 30));
  if (pull.exitCode == 0 && File(recording.localPath).existsSync()) {
    recording.ready = true;
    _recordingFiles['$serial:${recording.id}'] = recording;
  } else {
    final pullErr = (pull.stderr as String).trim();
    final procErr = (await recording.stderrOutput ?? '').trim();
    recording.error = pullErr.isNotEmpty
        ? pullErr
        : procErr.isNotEmpty
        ? procErr
        : '录制文件导出失败';
  }
  recording.finalizing = false;
}

Future<void> _ensureRecordingFinalized(
  String serial,
  _ScreenRecording recording,
) => recording.finalization ??= _finalizeRecording(serial, recording);

Future<Map<String, Object?>> _stopRecording(String serial) async {
  _validateSerial(serial);
  final recording = _recordings[serial];
  if (recording == null || recording.ready) return _recordingStatus(serial);
  if (recording.error != null) return _recordingStatus(serial);
  recording.stopTimer?.cancel();
  if (_isIosSimulator(serial)) {
    await _stopIosRecordingProcess(recording);
    await recording.process.exitCode.timeout(
      const Duration(seconds: 15),
      onTimeout: () {
        recording.process.kill(ProcessSignal.sigkill);
        return -1;
      },
    );
    await _ensureRecordingFinalized(serial, recording);
    return _recordingStatus(serial);
  }
  final stopped = await _run(await _requireAdb(), [
    '-s',
    serial,
    'shell',
    'pkill',
    '-2',
    'screenrecord',
  ]);
  if (stopped.exitCode != 0) {
    await _run(await _requireAdb(), [
      '-s',
      serial,
      'shell',
      'killall',
      '-2',
      'screenrecord',
    ]);
  }
  await recording.process.exitCode.timeout(
    const Duration(seconds: 5),
    onTimeout: () {
      recording.process.kill(ProcessSignal.sigkill);
      return -1;
    },
  );
  await _ensureRecordingFinalized(serial, recording);
  return _recordingStatus(serial);
}

Future<void> _stopIosRecordingProcess(_ScreenRecording recording) async {
  final children = await _run('/usr/bin/pgrep', [
    '-P',
    '${recording.process.pid}',
  ]);
  final childPid = RegExp(
    r'^\d+$',
    multiLine: true,
  ).firstMatch(children.stdout as String)?.group(0);
  if (childPid != null) {
    final result = await _run('/bin/kill', ['-INT', '-$childPid']);
    if (result.exitCode == 0) return;
  }
  recording.process.stdin.add(const [3]);
  await recording.process.stdin.flush();
}

Future<void> _recordingDownload(
  HttpRequest request,
  String serial, {
  String? recordingId,
}) async {
  _validateSerial(serial);
  final recording = recordingId == null
      ? _recordings[serial]
      : _recordingFiles['$serial:$recordingId'];
  if (recording == null || !recording.ready) throw StateError('录制文件尚未准备好');
  final file = File(recording.localPath);
  final length = await file.length();
  final range = request.headers.value(HttpHeaders.rangeHeader);
  request.response.headers.contentType = ContentType('video', 'mp4');
  request.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
  if (range != null) {
    final match = RegExp(r'^bytes=(\d*)-(\d*)$').firstMatch(range);
    final startRaw = match?.group(1) ?? '';
    final endRaw = match?.group(2) ?? '';
    if (match == null ||
        length == 0 ||
        (startRaw.isEmpty && endRaw.isEmpty)) {
      request.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
      request.response.headers.set(
        HttpHeaders.contentRangeHeader,
        'bytes */$length',
      );
      await request.response.close();
      return;
    }
    int start;
    int requestedEnd;
    if (startRaw.isEmpty) {
      final suffix = int.parse(endRaw);
      if (suffix <= 0) {
        request.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
        request.response.headers.set(
          HttpHeaders.contentRangeHeader,
          'bytes */$length',
        );
        await request.response.close();
        return;
      }
      start = (length - suffix).clamp(0, length - 1);
      requestedEnd = length - 1;
    } else {
      start = int.parse(startRaw);
      requestedEnd = endRaw.isEmpty ? length - 1 : int.parse(endRaw);
    }
    if (start >= length || start > requestedEnd) {
      request.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
      request.response.headers.set(
        HttpHeaders.contentRangeHeader,
        'bytes */$length',
      );
      await request.response.close();
      return;
    }
    final end = requestedEnd.clamp(start, length - 1);
    request.response.statusCode = HttpStatus.partialContent;
    request.response.headers.set(
      HttpHeaders.contentRangeHeader,
      'bytes $start-$end/$length',
    );
    request.response.headers.contentLength = end - start + 1;
    await request.response.addStream(file.openRead(start, end + 1));
  } else {
    request.response.headers.contentLength = length;
    await request.response.addStream(file.openRead());
  }
  await request.response.close();
}

Future<Map<String, Object>> _deleteRecording(
  String serial,
  String recordingId,
) async {
  _validateSerial(serial);
  if (!RegExp(r'^\d+$').hasMatch(recordingId))
    throw ArgumentError('录制记录 ID 无效');
  final key = '$serial:$recordingId';
  final recording = _recordingFiles[key];
  if (recording == null) return {'deleted': false, 'recordingId': recordingId};
  recording.stopTimer?.cancel();
  await _deleteRecordingFiles(serial, recording);
  _recordingFiles.remove(key);
  if (identical(_recordings[serial], recording)) _recordings.remove(serial);
  return {'deleted': true, 'recordingId': recordingId};
}

Future<Map<String, Object>> _clearRecordings(String serial) async {
  _validateSerial(serial);
  final entries = _recordingFiles.entries
      .where((entry) => entry.key.startsWith('$serial:'))
      .toList();
  for (final entry in entries) {
    entry.value.stopTimer?.cancel();
    await _deleteRecordingFiles(serial, entry.value);
    _recordingFiles.remove(entry.key);
    if (identical(_recordings[serial], entry.value)) _recordings.remove(serial);
  }
  return {'deleted': entries.length};
}

Future<void> _deleteRecordingFiles(
  String serial,
  _ScreenRecording recording,
) async {
  final local = File(recording.localPath);
  if (await local.exists()) await local.delete();
  if (_isIosSimulator(serial)) return;
  try {
    await _run(await _requireAdb(), [
      '-s',
      serial,
      'shell',
      'rm',
      '-f',
      _shellQuote(recording.remotePath),
    ]);
  } catch (_) {
    // The local history should still be removable while a device is offline.
  }
}

Future<void> _screenshot(HttpRequest request, String serial) async {
  if (_isIosSimulator(serial)) {
    final temporary = await Directory.systemTemp.createTemp(
      'device-center-shot-',
    );
    final file = File(
      '${temporary.path}${Platform.pathSeparator}screenshot.png',
    );
    try {
      final result = await _run('/usr/bin/xcrun', [
        'simctl',
        'io',
        _iosUdid(serial),
        'screenshot',
        '--type=png',
        file.path,
      ]);
      if (result.exitCode != 0 ||
          !file.existsSync() ||
          file.lengthSync() == 0) {
        throw StateError(
          result.stderr.toString().trim().isEmpty
              ? 'iOS Simulator 截图失败'
              : result.stderr.toString(),
        );
      }
      request.response.headers.contentType = ContentType('image', 'png');
      request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
      await request.response.addStream(file.openRead());
      await request.response.close();
    } finally {
      await temporary.delete(recursive: true);
    }
    return;
  }
  _validateSerial(serial);
  final adb = await _requireAdb();
  final result = await runProcess(
    adb,
    ['-s', serial, 'exec-out', 'screencap', '-p'],
    timeout: const Duration(seconds: 10),
    binary: true,
  );
  final image = _pngPayload(result.stdout as List<int>);
  final error = (result.stderr as String).trim();
  if (result.exitCode != 0 || image.isEmpty) {
    throw StateError(error.isNotEmpty ? error : '截图失败，模拟器可能已离线');
  }
  request.response.headers.contentType = ContentType('image', 'png');
  request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
  request.response.add(image);
  await request.response.close();
}

