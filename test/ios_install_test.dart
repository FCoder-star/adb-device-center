import 'dart:async';
import 'dart:io';

import '../bin/ios_install.dart';
import '../bin/uploads.dart';

void check(bool condition, String label) {
  if (!condition) throw StateError(label);
  stdout.writeln('PASS $label');
}

Future<void> main() async {
  Future<TemporaryUpload> fixture() =>
      receiveUpload(Stream.value([1]), 'ios-test');
  Future<void> extract(File archive, Directory destination) async {
    await Directory('${destination.path}/Demo.app/Frameworks/Nested.app')
        .create(recursive: true);
    await File('${destination.path}/Demo.app/Info.plist')
        .writeAsString('fixture');
  }

  final upload = await fixture();
  final started = Completer<String>();
  final release = Completer<void>();
  final installing = installIosArchive(upload, (path) async {
    started.complete(path);
    await release.future;
    check(
      File('$path/Info.plist').existsSync(),
      'bundle exists until installer finishes',
    );
    return 'installed';
  }, extract: extract);
  final path = await started.future;
  await Future<void>.delayed(const Duration(milliseconds: 30));
  check(
    Directory(path).existsSync(),
    'pending install retains extracted directory',
  );
  release.complete();
  check(
    await installing == 'installed' && !upload.directory.existsSync(),
    'successful install cleans archive and extraction',
  );
  for (final mode in ['installer', 'extractor', 'multiple']) {
    final failed = await fixture();
    var rejected = false;
    try {
      await installIosArchive(
        failed,
        (_) async {
          throw StateError('installer failed');
        },
        extract: (file, directory) async {
          if (mode == 'extractor') throw StateError('extractor failed');
          await extract(file, directory);
          if (mode == 'multiple')
            await Directory('${directory.path}/Second.app').create();
        },
      );
    } catch (_) {
      rejected = true;
    }
    check(
      rejected && !failed.directory.existsSync(),
      '$mode failure cleans archive and extraction',
    );
  }
}
