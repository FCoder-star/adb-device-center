import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import '../bin/automation_scripts.dart';
import '../bin/crash_retrace.dart';
import '../bin/ipa_inspector.dart';
import '../bin/sqlite_inspector.dart';

void check(bool condition, String message) {
  if (!condition) throw StateError('FAIL: $message');
}

void checkThrows(void Function() fn, String message) {
  try {
    fn();
  } catch (_) {
    return;
  }
  throw StateError('FAIL (expected throw): $message');
}

/// Builds a minimal valid uncompressed ZIP archive from name -> bytes entries.
Uint8List buildZipBytes(Map<String, Uint8List> files) {
  final out = BytesBuilder(copy: false);
  final central = BytesBuilder(copy: false);
  var count = 0;

  void addU16(BytesBuilder b, int v) =>
      b.add([v & 0xff, (v >> 8) & 0xff]);
  void addU32(BytesBuilder b, int v) => b.add([
        v & 0xff,
        (v >> 8) & 0xff,
        (v >> 16) & 0xff,
        (v >> 24) & 0xff,
      ]);

  for (final entry in files.entries) {
    final nameBytes = utf8.encode(entry.key);
    final payload = entry.value;
    final offset = out.length;

    // Local file header
    addU32(out, 0x04034b50);
    addU16(out, 20);
    addU16(out, 0);
    addU16(out, 0); // stored
    addU16(out, 0);
    addU16(out, 0);
    addU32(out, 0);
    addU32(out, payload.length);
    addU32(out, payload.length);
    addU16(out, nameBytes.length);
    addU16(out, 0);
    out.add(nameBytes);
    out.add(payload);

    // Central directory header
    addU32(central, 0x02014b50);
    addU16(central, 20);
    addU16(central, 20);
    addU16(central, 0);
    addU16(central, 0);
    addU16(central, 0);
    addU16(central, 0);
    addU32(central, 0);
    addU32(central, payload.length);
    addU32(central, payload.length);
    addU16(central, nameBytes.length);
    addU16(central, 0);
    addU16(central, 0);
    addU16(central, 0);
    addU16(central, 0);
    addU32(central, 0);
    addU32(central, offset);
    central.add(nameBytes);
    count++;
  }

  final cdOffset = out.length;
  final cdBytes = central.takeBytes();
  out.add(cdBytes);

  // End of central directory
  addU32(out, 0x06054b50);
  addU16(out, 0);
  addU16(out, 0);
  addU16(out, count);
  addU16(out, count);
  addU32(out, cdBytes.length);
  addU32(out, cdOffset);
  addU16(out, 0);
  return out.takeBytes();
}

/// Builds a minimal valid Apple binary plist (`bplist00`) dictionary of string->string.
Uint8List buildSimpleBinaryPlist(Map<String, String> entries) {
  final out = BytesBuilder(copy: false);
  out.add(ascii.encode('bplist00'));
  final offsets = <int>[];

  // Object 0: dict with N entries
  offsets.add(out.length);
  final n = entries.length;
  out.add([0xd0 | n]);
  for (var i = 0; i < n; i++) {
    out.add([1 + i]); // key refs
  }
  for (var i = 0; i < n; i++) {
    out.add([1 + n + i]); // val refs
  }

  void writeAscii(String s) {
    offsets.add(out.length);
    final raw = ascii.encode(s);
    if (raw.length < 15) {
      out.add([0x50 | raw.length]);
    } else {
      out.add([0x5f, 0x10, raw.length]);
    }
    out.add(raw);
  }

  for (final k in entries.keys) {
    writeAscii(k);
  }
  for (final v in entries.values) {
    writeAscii(v);
  }

  final offsetTableOffset = out.length;
  for (final off in offsets) {
    out.add([(off >> 8) & 0xff, off & 0xff]);
  }

  // 32-byte trailer
  final trailer = Uint8List(32);
  final bd = ByteData.sublistView(trailer);
  trailer[6] = 2; // offsetSize
  trailer[7] = 1; // objectRefSize
  bd.setUint64(8, offsets.length, Endian.big);
  bd.setUint64(16, 0, Endian.big); // topObject
  bd.setUint64(24, offsetTableOffset, Endian.big);
  out.add(trailer);
  return out.takeBytes();
}

Future<void> main() async {
  final temp = await Directory.systemTemp.createTemp('device-center-p1-test-');
  try {
    // 1. Automation scripts persistence & validation
    final scriptsFile = File('${temp.path}/local/automation-scripts.json');
    final store = AutomationScriptsStore(scriptsFile);
    check((await store.read()).isEmpty, 'empty when scripts file absent');
    await store.save([
      {
        'id': 'smoke-1',
        'name': '登录冒烟',
        'steps': [
          {'type': 'home'},
          {
            'type': 'wait-node',
            'matchBy': 'text',
            'query': '登录',
            'timeoutSec': 12,
            'tapOnMatch': true,
          },
          {'type': 'tap', 'x': 120, 'y': 340, 'width': 1080, 'height': 2400},
          {'type': 'wait', 'ms': 1500},
        ],
      },
    ]);
    final loaded = await store.read();
    check(loaded.length == 1, 'persisted 1 automation script');
    final savedSteps = loaded.first['steps'] as List;
    check(savedSteps.length == 4, 'persisted all 4 steps');
    check(
      (savedSteps[1] as Map)['type'] == 'wait-node' &&
          (savedSteps[1] as Map)['tapOnMatch'] == true,
      'preserved wait-node step fields',
    );
    checkThrows(
      () => validateAutomationScripts([
        {
          'id': 'bad',
          'name': 'bad',
          'steps': [
            {'type': 'shell-exec', 'cmd': 'rm -rf /'},
          ],
        },
      ]),
      'rejects unknown automation step type',
    );
    checkThrows(
      () => validateAutomationScripts([
        {
          'id': 'bad-wait',
          'name': 'bad',
          'steps': [
            {'type': 'wait-node', 'matchBy': 'text', 'query': '   '},
          ],
        },
      ]),
      'rejects empty wait-node query',
    );

    // 2. Dropbox crash / ANR parsing
    const sampleDropbox = '''
2026-12-29 10:00:00 data_app_crash (text, 250 bytes)
========================================
Process: com.demo.app
Package: com.demo.app v12 (1.2.0)
java.lang.NullPointerException: Attempt to invoke virtual method
\tat a.b.c(SourceFile:15)
2026-12-29 11:30:00 data_app_anr (text, 320 bytes)
========================================
Process: com.other.app
Package: com.other.app v3 (0.3.0)
Subject: Input dispatching timed out (Waiting to send non-key event)
"main" prio=5 tid=1 Blocked
''';
    final parsedDrops = parseDropboxOutput(
      sampleDropbox,
      defaultTag: 'data_app_crash',
    );
    check(parsedDrops.length == 2, 'parsed 2 dropbox entries');
    check(parsedDrops.first.type == 'anr', 'newest ANR sorted first');
    check(
      parsedDrops.first.summary.contains('Input dispatching timed out'),
      'extracted ANR subject summary',
    );
    final filtered = parseDropboxOutput(
      sampleDropbox,
      defaultTag: 'data_app_crash',
      packageFilter: 'com.demo.app',
    );
    check(
      filtered.length == 1 && filtered.first.packageName == 'com.demo.app',
      'filtered dropbox entries by package',
    );

    // 3. ProGuard / R8 mapping parser & retracer (with line offset + inline frames)
    const sampleMapping = '''
# compiler: R8
com.demo.auth.LoginActivity -> a.b:
    10:20:void submitLogin(java.lang.String):100:110 -> c
    25:25:void com.demo.auth.Validator.checkToken():42:42 -> d
    25:25:void onResume():88:88 -> d
com.demo.auth.TokenException -> a.e:
''';
    const sampleTrace = '''
a.e: invalid token
\tat a.b.d(SourceFile:25)
\tat a.b.c(SourceFile:15)
\tat android.app.Activity.performResume(Activity.java:8000)
''';
    final retraced = ProguardMapping.parse(sampleMapping).retrace(sampleTrace);
    final text = retraced['retraced'] as String;
    check(
      text.contains('com.demo.auth.TokenException: invalid token'),
      'retraced exception class name',
    );
    check(
      text.contains('at com.demo.auth.Validator.checkToken(Validator.java:42)') &&
          text.contains('at com.demo.auth.LoginActivity.onResume(LoginActivity.java:88)'),
      'expanded R8 inline frames on line 25',
    );
    check(
      text.contains('at com.demo.auth.LoginActivity.submitLogin(LoginActivity.java:105)'),
      'calculated line offset 100 + (15 - 10) = 105',
    );
    check(
      retraced['matchedFrames'] == 2 && retraced['totalFrames'] == 3,
      'counted matched vs total frames accurately',
    );

    // 4. SQLite database viewer helpers + live sqlite3 query test
    final dbFiles = parseDatabaseFileList(
      'databases/app.db\ndatabases/app.db-wal\ndatabases/app.db-shm\ndatabases/cache.db-journal\ndatabases/cache.db\n',
    );
    check(dbFiles.length == 2, 'filtered out wal/shm/journal sidecars');
    check(
      dbFiles.first['name'] == 'app.db' && dbFiles.first['hasWal'] == true,
      'detected WAL sidecar on app.db',
    );
    checkThrows(
      () => validateDatabaseFileName('../secret.db'),
      'rejects path traversal database filename',
    );
    final csvRows = parseCsvTable('id,name\n1,"Alice, ""A"""\n2,Bob\n');
    check(
      csvRows.length == 2 && csvRows.first['name'] == 'Alice, "A"',
      'parsed RFC-4180 quoted CSV correctly',
    );
    final exportedCsv = formatRowsAsCsv(
      ['id', 'note'],
      [
        {'id': 1, 'note': 'hello, "world"'},
      ],
    );
    check(
      exportedCsv.contains('1,"hello, ""world"""'),
      'formatted CSV escaping commas and quotes',
    );

    final sqlite3 = await findSqlite3Executable();
    if (sqlite3 != null) {
      final dbFile = File('${temp.path}/sample.db');
      final init = await Process.run(sqlite3, [
        dbFile.path,
        "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, raw BLOB); INSERT INTO users VALUES (1, 'Alice', X'010203'), (2, 'Bob', NULL);",
      ]);
      check(init.exitCode == 0, 'created sample sqlite3 fixture');
      final tableInfo = await inspectSqliteFileTables(
        dbFile,
        sqlite3Path: sqlite3,
      );
      final tables = tableInfo['tables'] as List;
      check(
        tables.length == 1 && (tables.first as Map)['rowCount'] == 2,
        'inspected sqlite tables and row counts',
      );
      final query = await querySqliteFileTable(
        dbFile,
        'users',
        limit: 1,
        offset: 0,
        sqlite3Path: sqlite3,
      );
      check(
        query['totalRows'] == 2 && (query['rows'] as List).length == 1,
        'paginated sqlite table query',
      );
      check(
        ((query['rows'] as List).first as Map)['raw'] == '<BLOB 3 B>',
        'formatted BLOB column safely',
      );
      var threwSql = false;
      try {
        await querySqliteFileTable(
          dbFile,
          'users; DROP TABLE users;--',
          sqlite3Path: sqlite3,
        );
      } catch (_) {
        threwSql = true;
      }
      check(threwSql, 'rejected unknown/injected table name');
    }

    // 5. iOS IPA inspector (binary plist + XML plist + mobileprovision + sizes)
    final bplist = buildSimpleBinaryPlist({
      'CFBundleIdentifier': 'com.demo.bplist',
      'CFBundleName': 'BinApp',
    });
    final parsedBplist = parsePlistBytes(bplist) as Map;
    check(
      parsedBplist['CFBundleIdentifier'] == 'com.demo.bplist' &&
          parsedBplist['CFBundleName'] == 'BinApp',
      'decoded Apple binary plist bplist00',
    );

    const infoPlistXml = '''<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.demo.ios</string>
  <key>CFBundleDisplayName</key><string>Demo iOS</string>
  <key>CFBundleShortVersionString</key><string>2.4.0</string>
  <key>CFBundleVersion</key><string>240</string>
  <key>CFBundleExecutable</key><string>DemoApp</string>
  <key>MinimumOSVersion</key><string>15.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>NSCameraUsageDescription</key><string>用于扫码登录</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict></plist>''';

    const provisionXml = '''CMS-BINARY-HEADER-BYTES<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Name</key><string>Demo AdHoc Profile</string>
  <key>TeamName</key><string>Demo Team</string>
  <key>TeamIdentifier</key><array><string>ABCDE12345</string></array>
  <key>CreationDate</key><date>2026-01-01T00:00:00Z</date>
  <key>ExpirationDate</key><date>2027-01-01T00:00:00Z</date>
  <key>ProvisionedDevices</key><array>
    <string>00008110-000123456789001E</string>
    <string>00008120-000987654321002E</string>
  </array>
  <key>Entitlements</key><dict>
    <key>application-identifier</key><string>ABCDE12345.com.demo.ios</string>
    <key>get-task-allow</key><false/>
    <key>aps-environment</key><string>production</string>
  </dict>
</dict></plist>CMS-TRAILER''';

    final ipaFile = File('${temp.path}/demo.ipa');
    await ipaFile.writeAsBytes(
      buildZipBytes({
        'Payload/Demo.app/Info.plist': Uint8List.fromList(utf8.encode(infoPlistXml)),
        'Payload/Demo.app/embedded.mobileprovision':
            Uint8List.fromList(utf8.encode(provisionXml)),
        'Payload/Demo.app/DemoApp': Uint8List(4096),
        'Payload/Demo.app/Assets.car': Uint8List(2048),
      }),
    );

    final ipa = await inspectIpaFile(
      ipaFile,
      now: DateTime.utc(2026, 12, 20),
    );
    final app = ipa['app'] as Map;
    final prov = ipa['provision'] as Map;
    check(app['bundleId'] == 'com.demo.ios', 'extracted IPA Bundle ID');
    check(app['allowsArbitraryLoads'] == true, 'detected ATS arbitrary loads');
    check(
      (ipa['privacyPermissions'] as List).length == 1,
      'extracted NS*UsageDescription privacy key',
    );
    check(
      prov['distributionType'] == 'Ad Hoc（测试分发）',
      'classified Ad Hoc distribution type',
    );
    check(
      prov['deviceCount'] == 2 && prov['daysRemaining'] == 12 && prov['expired'] == false,
      'extracted UDIDs and expiry remaining days',
    );
    check(
      ((ipa['sizes'] as Map)['packed'] as Map)['total'] > 6000,
      'summarized IPA package sizes',
    );

    print('All P1 feature backend tests passed.');
  } finally {
    if (await temp.exists()) await temp.delete(recursive: true);
  }
}
