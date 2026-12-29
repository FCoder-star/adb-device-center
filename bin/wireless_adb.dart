import 'dart:async';
import 'dart:convert';
import 'dart:io';

String wirelessEndpoint(Object? value) {
  if (value is! String) throw ArgumentError('请输入 IP:连接端口');
  final match = RegExp(r'^([A-Za-z0-9][A-Za-z0-9.-]{0,252}):(\d{1,5})$').firstMatch(value.trim());
  if (match == null) throw ArgumentError('地址格式应为 IP:端口，例如 192.168.1.8:37123');
  final host = match.group(1)!;
  final port = int.parse(match.group(2)!);
  if (port < 1 || port > 65535 || host.contains('..') || host.endsWith('.') || host.endsWith('-')) throw ArgumentError('IP/主机名或端口无效');
  if (RegExp(r'^[0-9.]+$').hasMatch(host) && InternetAddress.tryParse(host)?.type != InternetAddressType.IPv4) throw ArgumentError('IPv4 地址无效');
  return '$host:$port';
}

String androidConnectionKind(String serial, {bool emulator = false}) {
  if (emulator || serial.startsWith('emulator-')) return 'emulator';
  if (serial.contains(':') || serial.contains('._tcp')) return 'wireless';
  return 'usb';
}

class WirelessAdb {
  WirelessAdb(this.findAdb);
  final Future<String> Function() findAdb;
  final _busy = <String>{};
  Future<({int code, String output})> run(List<String> args, {String? input}) async {
    final process = await Process.start(await findAdb(), args, runInShell: false);
    final out = process.stdout.transform(const Utf8Decoder(allowMalformed: true)).join();
    final err = process.stderr.transform(const Utf8Decoder(allowMalformed: true)).join();
    try {
      if (input != null) process.stdin.writeln(input);
      await process.stdin.close();
    } catch (_) {
      // Child exited before consuming stdin; exit code and output report failure.
    }
    var timedOut = false;
    final code = await process.exitCode.timeout(const Duration(seconds: 25), onTimeout: () {
      timedOut = true;
      process.kill(ProcessSignal.sigkill);
      return 124;
    });
    final drainTimeout = timedOut ? const Duration(milliseconds: 250) : const Duration(seconds: 5);
    final stdoutText = await out.timeout(drainTimeout, onTimeout: () => '');
    final stderrText = await err.timeout(drainTimeout, onTimeout: () => '');
    var output = '$stdoutText\n$stderrText'.trim();
    if (input != null) output = output.replaceAll(input, '******');
    return (code: code, output: output);
  }
  Future<Map<String, Object?>> action(String action, Map<String, dynamic> body) async {
    if (!['pair', 'connect', 'disconnect'].contains(action)) throw ArgumentError('未知无线操作');
    final endpoint = wirelessEndpoint(body['endpoint']);
    final code = body['code'];
    if (action == 'pair' && (code is! String || !RegExp(r'^\d{6}$').hasMatch(code))) throw ArgumentError('请输入手机显示的 6 位配对码');
    if (!_busy.add(endpoint)) throw StateError('该地址正在处理，请稍候');
    try {
      final result = await run([action, endpoint], input: action == 'pair' ? code as String : null);
      var success = result.code == 0 && (action == 'pair' ? result.output.toLowerCase().contains('successfully paired') : action == 'connect' ? RegExp(r'(already )?connected to', caseSensitive: false).hasMatch(result.output) : result.output.toLowerCase().contains('disconnected'));
      if (success && action == 'connect') {
        final state = await run(['-s', endpoint, 'get-state']);
        success = state.code == 0 && state.output.trim() == 'device';
      }
      return {'success': success, 'endpoint': endpoint, 'output': result.output, 'message': success ? action == 'pair' ? '配对成功。请使用无线调试主页的连接端口连接；它与配对端口不同。' : action == 'connect' ? '无线连接已就绪，可选择无线连接作为操作目标。' : '已断开此无线地址，USB 连接不受影响。' : result.code == 124 ? '操作超时，请检查同一局域网、手机无线调试开关和端口。' : '操作未成功。请核对配对/连接端口、配对码、局域网和防火墙设置。'};
    } finally { _busy.remove(endpoint); }
  }
  Future<Map<String, Object?>> discover() async {
    final result = await run(['mdns', 'services']);
    final services = <Map<String, String>>[];
    for (final line in result.output.split('\n')) {
      final match = RegExp(r'^(\S+)\s+(_adb-tls-(?:pairing|connect)\._tcp\.?)\s+(\S+)').firstMatch(line.trim());
      if (match == null) continue;
      try { services.add({'name': match.group(1)!, 'type': match.group(2)!.contains('pairing') ? 'pair' : 'connect', 'endpoint': wirelessEndpoint(match.group(3))}); } on ArgumentError { /* Unsupported address formats remain available through native ADB. */ }
    }
    return {'services': services, 'output': result.output, 'success': result.code == 0};
  }
}
