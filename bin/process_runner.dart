import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

/// Runs an owned subprocess without a shell. A timeout stops the process before
/// returning; inherited pipes cannot keep a timed-out request pending forever.
Future<ProcessResult> runProcess(
  String executable,
  List<String> arguments, {
  Duration timeout = const Duration(seconds: 10),
  bool binary = false,
  String? workingDirectory,
}) async {
  final process = await Process.start(
    executable,
    arguments,
    runInShell: false,
    workingDirectory: workingDirectory,
  );
  final output = BytesBuilder(copy: false);
  final errors = BytesBuilder(copy: false);
  final outputDone = Completer<void>();
  final errorsDone = Completer<void>();
  Object? streamError;
  final out = process.stdout.listen(
    output.add,
    onError: (Object error) {
      streamError = error;
    },
    onDone: outputDone.complete,
  );
  final err = process.stderr.listen(
    errors.add,
    onError: (Object error) {
      streamError = error;
    },
    onDone: errorsDone.complete,
  );
  var timedOut = false;
  final deadline = Stopwatch()..start();
  try {
    final code = await process.exitCode.timeout(
      timeout,
      onTimeout: () async {
        timedOut = true;
        process.kill(ProcessSignal.sigkill);
        await process.exitCode;
        return 124;
      },
    );
    final remaining = timeout - deadline.elapsed;
    try {
      await Future.wait([outputDone.future, errorsDone.future]).timeout(
        timedOut || remaining <= Duration.zero
            ? const Duration(milliseconds: 250)
            : remaining,
      );
    } on TimeoutException {
      timedOut = true;
    }
    final stderr = utf8.decode(errors.takeBytes(), allowMalformed: true);
    final bytes = output.takeBytes();
    if (streamError != null && !timedOut) throw streamError!;
    return ProcessResult(
      process.pid,
      timedOut ? 124 : code,
      binary ? bytes : utf8.decode(bytes, allowMalformed: true),
      timedOut ? '$stderr${stderr.isEmpty ? '' : '\n'}命令执行超时，已终止本次进程' : stderr,
    );
  } finally {
    await out.cancel();
    await err.cancel();
  }
}
