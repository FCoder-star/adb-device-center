import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'process_runner.dart';
import 'runtime_paths.dart';

class ScrcpySession {
  ScrcpySession(this.serial, this.options);
  final String serial;
  final Map<String, dynamic> options;
  final startedAt = DateTime.now().toIso8601String();
  final ready = Completer<void>();
  final logs = <String>[];
  Process? process;
  String status = 'starting';
  String? error;
  int? exitCode;
  bool stopping = false;
  void log(String line) {
    logs.add(line.length > 2000 ? line.substring(0, 2000) : line);
    if (logs.length > 120) logs.removeAt(0);
    if (status == 'starting' && RegExp(r'Texture:|New texture:').hasMatch(line)) status = 'running';
  }
  Map<String, Object?> toJson() => {
    'serial': serial, 'status': status, 'options': options,
    'startedAt': startedAt, 'error': error, 'exitCode': exitCode,
    'logs': logs.toList(),
  };
}

class ScrcpyManager {
  ScrcpyManager({required this.findExecutable, required this.findAdb});
  final Future<String?> Function() findExecutable;
  final Future<String> Function() findAdb;
  final sessions = <String, ScrcpySession>{};
  bool closing = false;

  Future<ProcessResult> probe(String executable, List<String> args) =>
      runProcess(executable, args, timeout: const Duration(seconds: 8));

  Future<Map<String, Object?>> health() async {
    final path = await findExecutable();
    if (path == null) return {'ready': false, 'message': '电脑尚未安装 scrcpy，安装后即可投屏。手机无需安装 App。'};
    final ProcessResult result;
    try {
      result = await probe(path, ['--version']);
    } catch (error) {
      return {'ready': false, 'path': path, 'message': formatProcessError(error, toolName: 'scrcpy')};
    }
    final combined = '${result.stdout}\n${result.stderr}'.trim();
    final version = RegExp(r'scrcpy\s+(\d+)\.(\d+)(?:\.\d+)?').firstMatch(combined);
    if (result.exitCode != 0) {
      final lower = combined.toLowerCase();
      if (lower.contains('dyld:') ||
          lower.contains('library not loaded') ||
          lower.contains('symbol not found') ||
          lower.contains('bad cpu type') ||
          lower.contains('permission denied') ||
          lower.contains('exec format error')) {
        return {'ready': false, 'path': path, 'message': formatProcessError(combined, toolName: 'scrcpy')};
      }
      return {'ready': false, 'path': path, 'message': '检测到 scrcpy，但无法正常启动（退出码 ${result.exitCode}）。可点击下方重新安装官方版本。'};
    }
    final supported = version != null && int.parse(version.group(1)!) >= 2;
    return {
      'ready': supported,
      'path': path,
      'version': version?.group(0),
      'message': supported ? 'scrcpy 已就绪' : '需要 scrcpy 2.0 或更新版本，请点击下方安装官方最新版 scrcpy。',
    };
  }

  static Map<String, dynamic> options(Map<String, dynamic> input) {
    const allowed = {'preset', 'control', 'audio', 'stayAwake', 'turnScreenOff', 'maxSize', 'maxFps', 'bitRate'};
    if (input.keys.any((key) => !allowed.contains(key))) throw ArgumentError('未知投屏配置');
    final preset = input['preset'] ?? 'balanced';
    const presets = {'smooth': [1280, 30, 4], 'balanced': [1920, 60, 8], 'clear': [0, 60, 16], 'custom': [1920, 60, 8]};
    if (!presets.containsKey(preset)) throw ArgumentError('画质预设无效');
    final values = presets[preset]!;
    final result = <String, dynamic>{'preset': preset};
    for (final key in ['control', 'audio', 'stayAwake', 'turnScreenOff']) {
      final value = input[key] ?? (key == 'control');
      if (value is! bool) throw ArgumentError('$key 必须是布尔值');
      result[key] = value;
    }
    for (final entry in {'maxSize': [values[0], 0, 8192], 'maxFps': [values[1], 1, 120], 'bitRate': [values[2], 1, 64]}.entries) {
      final value = preset == 'custom' ? input[entry.key] ?? entry.value[0] : entry.value[0];
      if (value is! int || value < entry.value[1] || value > entry.value[2]) throw ArgumentError('${entry.key} 超出允许范围');
      result[entry.key] = value;
    }
    if (result['control'] == false && (result['stayAwake'] == true || result['turnScreenOff'] == true)) {
      throw ArgumentError('仅观看模式不能设置保持唤醒或关闭手机屏幕');
    }
    return result;
  }

  static List<String> arguments(String serial, Map<String, dynamic> options) => [
    '--serial', serial, '--window-title', 'Device Center · $serial',
    '--video-codec=h264', '--max-size=${options['maxSize']}',
    '--max-fps=${options['maxFps']}', '--video-bit-rate=${options['bitRate']}M',
    if (options['audio'] == false) '--no-audio',
    if (options['control'] == false) '--no-control',
    if (options['stayAwake'] == true) '--stay-awake',
    if (options['turnScreenOff'] == true) '--turn-screen-off',
  ];

  static Map<String, String> processEnvironment(String scrcpyPath, String adbPath) {
    final env = <String, String>{'ADB': adbPath};
    final siblingServer = File('${File(scrcpyPath).parent.path}${Platform.pathSeparator}scrcpy-server');
    if (siblingServer.existsSync()) {
      env['SCRCPY_SERVER_PATH'] = siblingServer.path;
    }
    return env;
  }

  Future<Map<String, Object?>> start(String serial, Map<String, dynamic> input) async {
    if (closing) throw StateError('服务正在退出');
    if (!RegExp(r'^[A-Za-z0-9._:-]+$').hasMatch(serial) || serial.startsWith('ios-')) throw ArgumentError('仅支持 Android 设备');
    final existing = sessions[serial];
    if (existing != null && !['stopped', 'failed'].contains(existing.status)) return existing.toJson();
    final session = ScrcpySession(serial, options(input));
    sessions[serial] = session;
    try {
      final environment = await health();
      if (environment['ready'] != true) throw StateError(environment['message'].toString());
      final adb = await findAdb();
      final device = await probe(adb, ['-s', serial, 'get-state']);
      if (device.exitCode != 0 || device.stdout.toString().trim() != 'device') throw StateError('设备未连接或尚未授权 USB 调试：${device.stderr}');
      if (session.options['audio'] == true) {
        final sdk = await probe(adb, ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk']);
        if ((int.tryParse(sdk.stdout.toString().trim()) ?? 0) < 30) throw StateError('声音转发需要 Android 11 或更新版本，请关闭传输声音');
      }
      if (closing || session.stopping) { session.status = 'stopped'; return session.toJson(); }
      final scrcpyPath = environment['path'] as String;
      final Process process;
      try {
        process = await Process.start(
          scrcpyPath,
          arguments(serial, session.options),
          environment: processEnvironment(scrcpyPath, adb),
          runInShell: false,
        );
      } on ProcessException catch (error) {
        throw StateError(formatProcessError(error, toolName: 'scrcpy'));
      }
      session.process = process;
      // Native stdout may be block-buffered when captured. The state describes
      // the owned process, not a guarantee that a video frame has been rendered.
      final startupTimer = Timer(const Duration(seconds: 2), () {
        if (session.status == 'starting') session.status = 'running';
      });
      final streams = [process.stdout, process.stderr].map((stream) async {
        await for (final line in stream.transform(const Utf8Decoder(allowMalformed: true)).transform(const LineSplitter())) { session.log(line); }
      }).toList();
      unawaited(() async {
        final code = await process.exitCode;
        startupTimer.cancel();
        await Future.wait(streams);
        session.exitCode = code;
        session.status = session.stopping || code == 0 ? 'stopped' : 'failed';
        if (session.status == 'failed') session.error = '投屏已退出（$code），请检查连接、调试授权及下方日志。';
      }());
    } catch (error) {
      session.status = session.stopping ? 'stopped' : 'failed';
      session.error = error.toString();
    } finally { session.ready.complete(); }
    return session.toJson();
  }

  Future<Map<String, Object?>> stop(String serial) async {
    final session = sessions[serial];
    if (session == null) return {'serial': serial, 'status': 'stopped'};
    if (['stopped', 'failed'].contains(session.status)) return session.toJson();
    session.stopping = true;
    session.status = 'stopping';
    await session.ready.future;
    final process = session.process;
    if (process != null) {
      process.kill(ProcessSignal.sigterm);
      await process.exitCode.timeout(const Duration(seconds: 3), onTimeout: () { process.kill(ProcessSignal.sigkill); return -1; });
    }
    session.status = 'stopped';
    return session.toJson();
  }

  Future<void> close() async {
    closing = true;
    await Future.wait(sessions.keys.map(stop));
  }
}
