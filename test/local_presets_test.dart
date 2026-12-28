import 'dart:convert';
import 'dart:io';

import '../bin/local_presets.dart';

void check(bool condition, String label) {
  if (!condition) throw StateError(label);
  stdout.writeln('PASS $label');
}

Future<void> main() async {
  final directory = await Directory.systemTemp.createTemp(
    'local-presets-test-',
  );
  try {
    final store = LocalPresets(File('${directory.path}/local/quick-text.json'));
    check(
      (await store.read()).isEmpty,
      'new installations start with empty presets',
    );
    final groups = [
      {
        'category': '测试',
        'title': '分组',
        'fields': [
          {'label': '密码', 'value': 'synthetic-test-only', 'sensitive': true},
        ],
      },
    ];
    await store.save(groups);
    check(
      jsonEncode(await store.read()) == jsonEncode(groups),
      'local settings preserve grouping and sensitivity',
    );
    if (!Platform.isWindows)
      check(
        (await store.file.stat()).mode & 0x3f == 0,
        'local settings exclude group and other access',
      );
    var rejected = false;
    try {
      await store.save([
        {'fields': 'bad'},
      ]);
    } catch (_) {
      rejected = true;
    }
    check(
      rejected && jsonEncode(await store.read()) == jsonEncode(groups),
      'invalid updates preserve previous configuration',
    );
    await store.save([]);
    check(
      (await store.read()).isEmpty &&
          (await store.file.parent.list().toList()).length == 1,
      'deleting groups leaves no temporary copies',
    );
  } finally {
    await directory.delete(recursive: true);
  }
}
