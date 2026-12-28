import 'dart:io';
import '../bin/scrcpy_installer.dart';

void check(bool condition, String name) {
  if (!condition) throw StateError(name);
  stdout.writeln('PASS $name');
}

Future<void> main() async {
  final temp = await Directory.systemTemp.createTemp('scrcpy-installer-test-');
  try {
    final brew = File('${temp.path}/brew');
    await brew.writeAsString('#!/bin/sh\n[ "\$1" = install ] && [ "\$2" = scrcpy ] || exit 9\necho installing\nsleep 0.1\nexit 0\n');
    await Process.run('/bin/chmod', ['+x', brew.path]);
    var probes = 0;
    final installer = ScrcpyInstaller(findBrew: () async => brew.path, health: () async => {'ready': ++probes > 1});
    await installer.start();
    final task = installer.task;
    await installer.start();
    check(identical(task, installer.task), 'duplicate clicks reuse installation task');
    await task;
    check(installer.status == 'succeeded' && probes == 2, 'installation rechecks readiness');
    check(installer.logs.contains('installing'), 'installation output is captured');
    await installer.start();
    await installer.task;
    check(installer.status == 'succeeded' && installer.logs.length == 1, 'installed scrcpy skips installation');
    final missing = ScrcpyInstaller(findBrew: () async => null, health: () async => {'ready': false});
    await missing.start();
    await missing.task;
    check(missing.status == 'failed' && (await missing.snapshot())['available'] == false, 'missing Homebrew is actionable');
    await brew.writeAsString('#!/bin/sh\necho network-failed >&2\nexit 1\n');
    final failing = ScrcpyInstaller(findBrew: () async => brew.path, health: () async => {'ready': false});
    await failing.start();
    await failing.task;
    check(failing.status == 'failed' && failing.logs.contains('network-failed'), 'failed install retains stderr');
    final failedTask = failing.task;
    await failing.start();
    await failing.task;
    check(!identical(failedTask, failing.task), 'failure can be retried');
  } finally { await temp.delete(recursive: true); }
}
