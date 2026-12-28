import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'android_artifacts.dart';

class Reproduction {
  Reproduction(this.serial, this.package, this.directory);
  final String serial;
  final String? package;
  final Directory directory;
  final startedAt = DateTime.now().toUtc().toIso8601String();
  String? endedAt;
  String? warning;
  Process? process;
  Timer? timer;
  Future<void>? completed;
  int bytes = 0;
  bool stopping = false;
  File get file => File('${directory.path}/logcat.txt');
  Map<String, Object?> toJson() => {'serial': serial, 'package': package, 'startedAt': startedAt, 'endedAt': endedAt, 'warning': warning, 'bytes': bytes, 'status': endedAt == null ? 'recording' : 'finished'};
  Future<void> stop() async {
    stopping = true;
    timer?.cancel();
    process?.kill(ProcessSignal.sigterm);
    if (process != null) await process!.exitCode.timeout(const Duration(seconds: 3), onTimeout: () { process!.kill(ProcessSignal.sigkill); return -1; });
    await completed;
    endedAt ??= DateTime.now().toUtc().toIso8601String();
  }
}

class TestWorkflow {
  TestWorkflow(this.findAdb);
  final Future<String> Function() findAdb;
  final recordings = <String, Reproduction>{};
  final busy = <String>{};
  final resetting = <String>{};

  Future<Map<String, Object?>> reset(String serial, String package, bool confirmed) async {
    if (!confirmed) throw ArgumentError('必须确认清除应用全部数据');
    final key = '$serial/$package';
    if (!resetting.add(key)) throw StateError('该应用正在重置');
    final steps = <Map<String, Object?>>[];
    try {
      final adb = await findAdb();
      final listed = await artifactRun(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '-3', package]);
      if (listed.exitCode != 0 || !listed.stdout.toString().split('\n').map((s) => s.trim()).contains('package:$package')) throw StateError('仅允许重置已安装的用户应用，请刷新应用列表');
      for (final step in <(String, List<String>)>[
        ('停止应用', ['shell', 'am', 'force-stop', package]),
        ('清除数据', ['shell', 'pm', 'clear', package]),
        ('重新启动', ['shell', 'monkey', '-p', package, '-c', 'android.intent.category.LAUNCHER', '1']),
      ]) {
        final result = await artifactRun(adb, ['-s', serial, ...step.$2]);
        final output = '${result.stdout}\n${result.stderr}'.trim();
        final success = result.exitCode == 0 && (step.$1 != '清除数据' || result.stdout.toString().trim() == 'Success') && (step.$1 != '重新启动' || output.contains('Events injected: 1'));
        steps.add({'step': step.$1, 'success': success, 'output': output});
        if (!success) return {'success': false, 'serial': serial, 'package': package, 'steps': steps, 'message': '重置在「${step.$1}」失败，后续步骤未执行。已完成的步骤不会回滚。'};
      }
      return {'success': true, 'serial': serial, 'package': package, 'steps': steps, 'message': '已停止、清除数据并重新启动应用。'};
    } finally { resetting.remove(key); }
  }

  Future<Reproduction> start(String serial, String? package) async {
    if (!busy.add(serial)) throw StateError('当前设备正在处理复现记录');
    try {
      if (recordings.containsKey(serial)) throw StateError('已有复现记录，请先导出或丢弃后再开始');
      if (recordings.length >= 4) throw StateError('最多保留 4 台设备的复现记录，请先丢弃不需要的记录');
      final adb = await findAdb();
      final deviceTime = await artifactRun(adb, ['-s', serial, 'shell', "date '+%m-%d %H:%M:%S.000'"]);
      final time = deviceTime.stdout.toString().trim();
      if (deviceTime.exitCode != 0 || !RegExp(r'^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.000$').hasMatch(time)) throw StateError('无法读取设备时间，请确认设备在线');
      final directory = await Directory.systemTemp.createTemp('device-center-reproduction-');
      final session = Reproduction(serial, package, directory);
      try {
        final process = await Process.start(adb, ['-s', serial, 'logcat', '-b', 'main', '-b', 'system', '-b', 'crash', '-v', 'threadtime', '-T', time]);
        session.process = process;
        final sink = session.file.openWrite();
        final out = () async {
          await for (final chunk in process.stdout) {
            final remaining = 20 * 1024 * 1024 - session.bytes;
            if (remaining <= 0) continue;
            final accepted = chunk.length > remaining ? chunk.sublist(0, remaining) : chunk;
            sink.add(accepted); session.bytes += accepted.length;
            if (session.bytes >= 20 * 1024 * 1024) { session.warning = '日志达到 20 MiB 上限，记录提前结束。'; process.kill(); }
          }
          await sink.close();
        }();
        final errors = () async {
          await for (final chunk in process.stderr.transform(const Utf8Decoder(allowMalformed: true))) { session.warning = ((session.warning ?? '') + chunk).substring(0, ((session.warning ?? '') + chunk).length.clamp(0, 4000)); }
        }();
        session.completed = () async {
          final code = await process.exitCode;
          await Future.wait([out, errors]);
          session.timer?.cancel();
          session.endedAt = DateTime.now().toUtc().toIso8601String();
          if (!session.stopping) session.warning ??= '日志进程退出（$code），可能设备已断开；保留已收到的日志。';
        }();
        session.timer = Timer(const Duration(minutes: 15), () { session.warning = '达到 15 分钟上限，记录自动结束。'; unawaited(session.stop()); });
        recordings[serial] = session;
        return session;
      } catch (_) { await directory.delete(recursive: true); rethrow; }
    } finally { busy.remove(serial); }
  }
  Future<void> discard(String serial) async {
    if (!busy.add(serial)) throw StateError('复现记录正在导出，请稍候');
    try {
      final session = recordings[serial];
      if (session == null) return;
      await session.stop();
      await session.directory.delete(recursive: true);
      recordings.remove(serial);
    } finally { busy.remove(serial); }
  }
  Future<void> close() async { for (final serial in recordings.keys.toList()) { if (!busy.contains(serial)) await discard(serial); } }
}
