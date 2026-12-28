import 'dart:io';

import '../bin/process_runner.dart';

void check(bool condition, String label) {
  if (!condition) throw StateError(label);
  stdout.writeln('PASS $label');
}

Future<void> main() async {
  final result = await runProcess('/bin/sh', [
    '-c',
    'printf output; printf failure >&2; exit 7',
  ]);
  check(
    result.exitCode == 7 &&
        result.stdout == 'output' &&
        result.stderr == 'failure',
    'nonzero exit preserves stdout and stderr',
  );
  final data = await runProcess('/usr/bin/printf', [
    r'\377\000A',
  ], binary: true);
  check(
    (data.stdout as List<int>).join(',') == '255,0,65',
    'binary output remains unchanged',
  );
  final watch = Stopwatch()..start();
  final timeout = await runProcess('/bin/sleep', [
    '5',
  ], timeout: const Duration(milliseconds: 80));
  check(
    timeout.exitCode == 124 && timeout.stderr.toString().contains('超时'),
    'timeout is distinct from command failure',
  );
  check(
    !Process.killPid(timeout.pid, ProcessSignal.sigcont),
    'timed out subprocess has exited before returning',
  );
  check(watch.elapsedMilliseconds < 1500, 'timeout returns promptly');
  final temp = await Directory.systemTemp.createTemp('runner-test-');
  try {
    final marker = '${temp.path}/late';
    final late = await runProcess('/bin/sh', [
      '-c',
      'sleep 0.3; printf late > "\$1"',
      'test',
      marker,
    ], timeout: const Duration(milliseconds: 40));
    await Future<void>.delayed(const Duration(milliseconds: 400));
    check(
      late.exitCode == 124 && !File(marker).existsSync(),
      'timed out command cannot continue later steps',
    );
  } finally {
    await temp.delete(recursive: true);
  }
}
