import 'dart:io';

import '../bin/play_review.dart';

void check(bool value, String label) {
  if (!value) throw StateError(label);
  print('PASS $label');
}

Future<void> main(List<String> args) async {
  final mapped = reviewMapping(
    '# comment\nfoo.Bar -> a.b:\n    int x -> a\nfoo.Baz -> foo.Baz:\n',
  );
  check(
    mapped['mapped'] == 2 && mapped['renamed'] == 1,
    'mapping counts class entries only',
  );
  final result = reviewR8({
    'stats': {'noObfuscationPercentage': 59, 'noShrinkingPercentage': 101},
  });
  check(
    result['obfuscation'] == 41 &&
        result['shrinking'] == null &&
        result['optimization'] == null,
    'missing R8 stats stay unknown',
  );
  final raw = reviewManifest(
    'E: uses-sdk (line=1)\n A: android:targetSdkVersion(0x01010270)=36\n E: meta-data (line=4)\n A: android:name="com.google.android.play.billingclient.version"\n A: android:value="8.1.0"',
    false,
  );
  check(
    raw['target'] == '36' && (raw['billing'] as List).single == '8.1.0',
    'APK attributes',
  );
  final bundle = reviewManifest(
    '<manifest package="sample"><uses-sdk android:targetSdkVersion="35"/><meta-data android:name="unrelated" android:value="7.0.0"/></manifest>',
    true,
  );
  check(
    bundle['target'] == '35' && (bundle['billing'] as List).isEmpty,
    'unrelated versions ignored',
  );
  for (final path in args) {
    final aab = path.endsWith('.aab');
    final data = await reviewPackage(File(path), aab);
    print(data);
    check(
      data['target'] == '36' &&
          (data['billing'] as List).single == '8.1.0' &&
          data['classes'] == 1,
      'real manifest and DEX $path',
    );
    if (aab)
      check(
        (data['r8'] as Map)['obfuscation'] == 0,
        'zero is a valid R8 value',
      );
  }
}
