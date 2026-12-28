import 'dart:io';
import '../bin/wireless_adb.dart';

void check(bool condition, String name) {
  if (!condition) throw StateError(name);
  stdout.writeln('PASS $name');
}

Future<void> main() async {
  check(wirelessEndpoint(' 192.168.1.8:37123 ') == '192.168.1.8:37123', 'normalize endpoint');
  for (final value in ['', '-x:123', '1.2.3.999:123', 'host:0', 'host:65536', 'host:123;echo bad']) {
    var rejected = false;
    try { wirelessEndpoint(value); } on ArgumentError { rejected = true; }
    check(rejected, 'reject invalid endpoint $value');
  }
  check(androidConnectionKind('USB123') == 'usb' && androidConnectionKind('192.168.1.8:123') == 'wireless' && androidConnectionKind('adb-test._adb-tls-connect._tcp') == 'wireless' && androidConnectionKind('emulator-5554') == 'emulator', 'classify USB, network, mDNS and emulator transports');
  final temp = await Directory.systemTemp.createTemp('wireless-adb-test-');
  try {
    final adb = File('${temp.path}/adb');
    await adb.writeAsString(r'''#!/bin/sh
case "$1" in
 pair) read code; echo "Successfully paired to $2 [$code]" ;;
 connect) if [ "$2" = 'bad:123' ]; then echo 'failed to connect'; else echo "connected to $2"; fi ;;
 disconnect) [ -n "$2" ] || exit 2; echo "disconnected $2" ;;
 -s) echo device ;;
 mdns) echo 'test _adb-tls-pairing._tcp. 192.168.1.8:123'; echo 'test _adb-tls-connect._tcp. 192.168.1.8:456' ;;
esac
''');
    await Process.run('/bin/chmod', ['+x', adb.path]);
    final manager = WirelessAdb(() async => adb.path);
    final paired = await manager.action('pair', {'endpoint': 'phone:123', 'code': '123456'});
    check(paired['success'] == true && !paired['output'].toString().contains('123456'), 'pair via stdin and redact pairing code');
    check((await manager.action('connect', {'endpoint': 'phone:456'}))['success'] == true, 'connect verifies device ready');
    check((await manager.action('connect', {'endpoint': 'bad:123'}))['success'] == false, 'ADB zero exit code does not hide connection failure');
    check((await manager.action('disconnect', {'endpoint': 'phone:456'}))['success'] == true, 'disconnect targets a single endpoint');
    final services = (await manager.discover())['services'] as List;
    check(services.length == 2 && services[0]['type'] == 'pair' && services[1]['type'] == 'connect', 'discovery separates pairing and connection ports');
  } finally { await temp.delete(recursive: true); }
}
