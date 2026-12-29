import 'dart:typed_data';

import '../bin/package_archive.dart';

import 'dart:io';

import '../bin/play_review.dart';

void check(bool value, String label) {
  if (!value) throw StateError(label);
  print('PASS $label');
}

Future<void> main(List<String> args) async {
  const digest = "380464e65d62edcb99e0d3d30e6618cd0ba786e5";
  const log =
      "Signer #1 certificate SHA-1 digest: $digest\nSigner #1 public key SHA-1 digest: $digest\nSigner #2 certificate SHA-1 digest: $digest";
  final hashes = facebookKeyHashes(ProcessResult(1, 0, log, ""));
  check(
    hashes.length == 2 && hashes["1"] == "OARk5l1i7cuZ4NPTDmYYzQunhuU=",
    "Facebook Key Hash matches OpenSSL",
  );
  check(
    facebookKeyHashes(ProcessResult(1, 1, log, "")).isEmpty,
    "reject unverified signer output",
  );
  final flags =
      reviewManifest(
            '<manifest><uses-sdk android:targetSdkVersion="36"/><application android:debuggable="true" android:allowBackup="false" android:networkSecurityConfig="@xml/network"/></manifest>',
            true,
          )['manifest']
          as List;
  check(
    flags[0]['review'] == true &&
        flags[1]['review'] == false &&
        flags[2]['review'] == true,
    'manifest flags and network precedence',
  );
  final defaults =
      reviewManifest(
            'E: uses-sdk (line=1)\n A: android:targetSdkVersion(0x01010270)=27\n E: application (line=2)',
            false,
          )['manifest']
          as List;
  check(defaults[2]['value'] == '默认 true', 'legacy cleartext default');
  check(
    apkSchemes(
          'Verified using v3.1 scheme (APK): true\nVerified using v4 scheme (APK): false',
          false,
        )['V4'] ==
        '未提供 .idsig',
    'V4 requires sidecar',
  );
  final sizes = packageSizes([
    PackageEntry('base/res/icon.png', 8, 30, 50, 0),
    PackageEntry('classes.dex', 8, 70, 120, 0),
  ], 130);
  check(
    ((sizes['packed'] as Map)['groups'] as Map)['封装开销'] == 30 &&
        (sizes['size'] as Map)['total'] == 170,
    'size totals and container overhead',
  );
  final inventory = SdkInventory()
    ..inspectClass('Lcom/facebook/FacebookSdk;')
    ..inspectClass('Lcom/adjust/sdk/Adjust;')
    ..properties('base/root/firebase-analytics.properties', 'version=22.0.0')
    ..properties(
      'META-INF/maven/com.google.android.gms/play-services-ads/pom.properties',
      'version=23.1.0',
    );
  check(
    inventory.report.length == 4 &&
        inventory.report.last['version'] == '23.1.0' &&
        inventory.report.first['version'] == '',
    'SDK evidence and version files',
  );
  final perms =
      reviewManifest(
            '<manifest><uses-permission android:name="android.permission.POST_NOTIFICATIONS"/><uses-permission-sdk-23 android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32"/><uses-permission android:name="android.permission.INTERNET"/></manifest>',
            true,
          )['permissions']
          as List;
  check(
    perms.length == 2 && perms.last['max'] == '32',
    'sensitive permissions and maxSdkVersion',
  );
  final elf = ByteData(120)
    ..setUint32(0, 0x7f454c46)
    ..setUint8(4, 2)
    ..setUint8(5, 1)
    ..setUint64(32, 64, Endian.little)
    ..setUint16(54, 56, Endian.little)
    ..setUint16(56, 1, Endian.little)
    ..setUint32(64, 1, Endian.little);
  for (final n in [4096, 16384]) {
    elf.setUint64(112, n, Endian.little);
    check(elfAlignment(elf.buffer.asUint8List()) == n, "ELF alignment $n");
  }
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
