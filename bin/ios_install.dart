import 'dart:io';

import 'process_runner.dart';
import 'uploads.dart';

typedef ArchiveExtractor = Future<void> Function(
  File archive,
  Directory destination,
);

Future<T> installIosArchive<T>(
  TemporaryUpload upload,
  Future<T> Function(String appPath) install, {
  ArchiveExtractor? extract,
}) => upload.use((archive) async {
  final directory = await Directory('${upload.directory.path}/extracted')
      .create();
  if (extract != null) {
    await extract(archive, directory);
  } else {
    final result = await runProcess('/usr/bin/ditto', [
      '-x',
      '-k',
      archive.path,
      directory.path,
    ], timeout: const Duration(minutes: 2));
    if (result.exitCode != 0) throw StateError(result.stderr.toString());
  }
  final bundles = await directory
      .list(recursive: true, followLinks: false)
      .where((entity) => entity is Directory && entity.path.endsWith('.app'))
      .cast<Directory>()
      .toList();
  final roots = bundles
      .where(
        (candidate) => !bundles.any(
          (other) =>
              other.path != candidate.path &&
              candidate.path.startsWith('${other.path}/'),
        ),
      )
      .toList();
  if (roots.length != 1) throw ArgumentError('ZIP 中必须且只能包含一个顶层 .app');
  return await install(roots.single.path);
});
