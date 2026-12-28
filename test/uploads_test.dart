import 'dart:async';
import 'dart:io';

import '../bin/uploads.dart';

void check(bool condition, String label) {
  if (!condition) throw StateError(label);
  stdout.writeln('PASS $label');
}

Future<void> main() async {
  final root = await Directory.systemTemp.createTemp('uploads-test-');
  try {
    final upload = await receiveUpload(
      Stream.fromIterable([
        [1, 2],
        [3],
      ]),
      'test',
      temporaryRoot: root,
      maxBytes: 3,
    );
    check(
      (await upload.file.readAsBytes()).join(',') == '1,2,3',
      'unknown content length accepts exactly the byte limit',
    );
    await upload.dispose();
    Future<void> rejected(
      Stream<List<int>> stream,
      String label, {
      int length = -1,
      int? status,
      Duration timeout = const Duration(seconds: 1),
    }) async {
      Object? error;
      try {
        await receiveUpload(
          stream,
          'test',
          temporaryRoot: root,
          contentLength: length,
          maxBytes: 3,
          idleTimeout: const Duration(milliseconds: 40),
          timeout: timeout,
        );
      } catch (e) {
        error = e;
      }
      check(
        error != null &&
            (status == null ||
                error is UploadException && error.statusCode == status),
        label,
      );
      check(await root.list().isEmpty, '$label cleans temporary files');
    }

    await rejected(
      Stream.fromIterable([
        [1],
        [2, 3, 4],
      ]),
      'chunked upload over limit rejected',
      status: 413,
    );
    await rejected(
      Stream.fromIterable([
        [1],
      ]),
      'declared oversize rejected',
      length: 4,
      status: 413,
    );
    await rejected(
      Stream.fromIterable([
        [1],
      ]),
      'truncated body rejected',
      length: 3,
    );
    await rejected(
      Stream.fromIterable([
        [1, 2],
      ]),
      'understated content length rejected',
      length: 1,
    );
    await rejected(const Stream.empty(), 'empty upload rejected');
    await rejected(
      Stream.error(const SocketException('disconnected')),
      'disconnected upload rejected',
    );
    final stalled = StreamController<List<int>>();
    await rejected(stalled.stream, 'idle upload times out', status: 408);
    await stalled.close();
    final continuous = StreamController<List<int>>();
    final timer = Timer.periodic(
      const Duration(milliseconds: 10),
      (_) => continuous.add([]),
    );
    await rejected(
      continuous.stream,
      'total deadline applies to active streams',
      timeout: const Duration(milliseconds: 65),
      status: 408,
    );
    timer.cancel();
    await continuous.close();
  } finally {
    await root.delete(recursive: true);
  }
}
