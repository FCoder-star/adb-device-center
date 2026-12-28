import 'dart:async';
import 'dart:io';

const maxUploadBytes = 1024 * 1024 * 1024;

class UploadException implements Exception {
  UploadException(this.message, {this.statusCode = HttpStatus.badRequest});
  final String message;
  final int statusCode;
  @override
  String toString() => message;
}

/// Uses actual bytes, including streams without Content-Length. Awaited writes
/// provide backpressure; both idle and total duration are bounded.
Future<int> writeUpload(
  Stream<List<int>> source,
  File file, {
  int contentLength = -1,
  int maxBytes = maxUploadBytes,
  Duration idleTimeout = const Duration(seconds: 30),
  Duration timeout = const Duration(minutes: 10),
}) async {
  if (contentLength > maxBytes) {
    throw UploadException(
      '文件不能超过 $maxBytes 字节',
      statusCode: HttpStatus.requestEntityTooLarge,
    );
  }
  final iterator = StreamIterator(source);
  final clock = Stopwatch()..start();
  RandomAccessFile? handle;
  var size = 0;
  try {
    handle = await file.open(mode: FileMode.write);
    while (true) {
      final remaining = timeout - clock.elapsed;
      if (remaining <= Duration.zero) throw TimeoutException('上传超时');
      if (!await iterator.moveNext().timeout(
        remaining < idleTimeout ? remaining : idleTimeout,
      ))
        break;
      final chunk = iterator.current;
      size += chunk.length;
      if (size > maxBytes) {
        throw UploadException(
          '文件不能超过 $maxBytes 字节',
          statusCode: HttpStatus.requestEntityTooLarge,
        );
      }
      await handle.writeFrom(chunk);
    }
    if (size == 0) throw UploadException('文件为空');
    if (contentLength >= 0 && size != contentLength)
      throw UploadException('上传未完成，请重新选择文件上传');
    return size;
  } on TimeoutException {
    throw UploadException('上传超时，请重试', statusCode: HttpStatus.requestTimeout);
  } finally {
    try {
      await iterator.cancel();
    } finally {
      await handle?.close();
    }
  }
}

class TemporaryUpload {
  TemporaryUpload(this.directory, this.file);
  final Directory directory;
  final File file;

  Future<void> dispose() async {
    if (await directory.exists()) await directory.delete(recursive: true);
  }

  Future<T> use<T>(Future<T> Function(File) operation) async {
    try {
      return await operation(file);
    } finally {
      await dispose();
    }
  }
}

Future<TemporaryUpload> receiveUpload(
  Stream<List<int>> source,
  String prefix, {
  int contentLength = -1,
  String extension = '',
  int maxBytes = maxUploadBytes,
  Duration idleTimeout = const Duration(seconds: 30),
  Duration timeout = const Duration(minutes: 10),
  Directory? temporaryRoot,
}) async {
  final directory = await (temporaryRoot ?? Directory.systemTemp).createTemp(
    'adb-device-center-$prefix-',
  );
  final upload = TemporaryUpload(
    directory,
    File('${directory.path}/payload$extension'),
  );
  try {
    await writeUpload(
      source,
      upload.file,
      contentLength: contentLength,
      maxBytes: maxBytes,
      idleTimeout: idleTimeout,
      timeout: timeout,
    );
    return upload;
  } catch (_) {
    await upload.dispose();
    rethrow;
  }
}
