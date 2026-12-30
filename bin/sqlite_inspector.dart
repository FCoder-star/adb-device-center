import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'process_runner.dart';

const maxSqlitePullBytes = 64 * 1024 * 1024;
final _validDbName = RegExp(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$');

void validateDatabaseFileName(String name) {
  if (!_validDbName.hasMatch(name) || name.contains('..')) {
    throw ArgumentError('数据库文件名无效');
  }
}

/// Filters primary SQLite database files from `run-as <pkg> find databases` output.
List<Map<String, Object?>> parseDatabaseFileList(String stdout) {
  final all = stdout
      .split('\n')
      .map((line) => line.trim().split('/').last)
      .where((name) => name.isNotEmpty && _validDbName.hasMatch(name))
      .toSet();
  final primaries = all
      .where(
        (name) =>
            !name.endsWith('-journal') &&
            !name.endsWith('-wal') &&
            !name.endsWith('-shm'),
      )
      .toList()
    ..sort();
  return primaries
      .map(
        (name) => <String, Object?>{
          'name': name,
          'hasWal': all.contains('$name-wal'),
          'hasShm': all.contains('$name-shm'),
        },
      )
      .toList();
}

Future<String?> findSqlite3Executable({
  Map<String, String>? environment,
  List<String>? extraCandidates,
}) async {
  final env = environment ?? Platform.environment;
  final override = env['DEVICE_CENTER_SQLITE3']?.trim();
  if (override != null && override.isNotEmpty && File(override).existsSync()) {
    return override;
  }
  final candidates = <String>[
    ...?extraCandidates,
    '/usr/bin/sqlite3',
    '/opt/homebrew/bin/sqlite3',
    '/usr/local/bin/sqlite3',
    '/opt/android-sdk/platform-tools/sqlite3',
    if (env['ANDROID_HOME'] != null)
      '${env['ANDROID_HOME']}/platform-tools/sqlite3',
    if (env['ANDROID_SDK_ROOT'] != null)
      '${env['ANDROID_SDK_ROOT']}/platform-tools/sqlite3',
  ];
  for (final path in candidates) {
    if (File(path).existsSync()) return path;
  }
  final lookup = await runProcess(
    Platform.isWindows ? 'where' : 'which',
    ['sqlite3'],
  );
  if (lookup.exitCode == 0) {
    final first = (lookup.stdout as String).trim().split('\n').first.trim();
    if (first.isNotEmpty && File(first).existsSync()) return first;
  }
  return null;
}

String quoteSqlIdent(String name) => '"${name.replaceAll('"', '""')}"';

/// Parses RFC-4180 CSV output from `sqlite3 -csv -header` into list of maps.
List<Map<String, Object?>> parseCsvTable(String csv) {
  final rows = <List<String>>[];
  final currentRow = <String>[];
  final cell = StringBuffer();
  var inQuotes = false;
  for (var i = 0; i < csv.length; i++) {
    final ch = csv[i];
    if (inQuotes) {
      if (ch == '"') {
        if (i + 1 < csv.length && csv[i + 1] == '"') {
          cell.write('"');
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell.write(ch);
      }
      continue;
    }
    if (ch == '"') {
      inQuotes = true;
    } else if (ch == ',') {
      currentRow.add(cell.toString());
      cell.clear();
    } else if (ch == '\r') {
      continue;
    } else if (ch == '\n') {
      currentRow.add(cell.toString());
      cell.clear();
      rows.add(List<String>.from(currentRow));
      currentRow.clear();
    } else {
      cell.write(ch);
    }
  }
  if (cell.isNotEmpty || currentRow.isNotEmpty) {
    currentRow.add(cell.toString());
    rows.add(currentRow);
  }
  if (rows.length < 2) return const [];
  final headers = rows.first;
  return rows.skip(1).where((r) => r.any((c) => c.isNotEmpty)).map((row) {
    final map = <String, Object?>{};
    for (var i = 0; i < headers.length; i++) {
      map[headers[i]] = i < row.length ? row[i] : '';
    }
    return map;
  }).toList();
}

String formatRowsAsCsv(List<String> columns, List<Map<String, Object?>> rows) {
  String esc(Object? value) {
    final text = value == null ? '' : '$value';
    if (text.contains(',') ||
        text.contains('"') ||
        text.contains('\n') ||
        text.contains('\r')) {
      return '"${text.replaceAll('"', '""')}"';
    }
    return text;
  }

  final out = StringBuffer()..writeln(columns.map(esc).join(','));
  for (final row in rows) {
    out.writeln(columns.map((c) => esc(row[c])).join(','));
  }
  return out.toString();
}

Future<List<Map<String, Object?>>> _querySqliteRows(
  String sqlite3,
  String dbPath,
  String sql,
) async {
  final jsonResult = await runProcess(
    sqlite3,
    ['-readonly', '-json', dbPath, sql],
  );
  if (jsonResult.exitCode == 0) {
    final text = (jsonResult.stdout as String).trim();
    if (text.isEmpty) return const [];
    final decoded = jsonDecode(text);
    if (decoded is List) {
      return decoded
          .whereType<Map>()
          .map((m) => m.map((k, v) => MapEntry('$k', v)))
          .toList();
    }
  }
  // Fallback for older sqlite3 (< 3.33) without -json support.
  final csvResult = await runProcess(
    sqlite3,
    ['-readonly', '-csv', '-header', dbPath, sql],
  );
  if (csvResult.exitCode != 0) {
    final err = (csvResult.stderr as String).trim();
    throw StateError(err.isEmpty ? '无法读取 SQLite 数据库，请确认文件未加密且未损坏' : err);
  }
  return parseCsvTable(csvResult.stdout as String);
}

Future<Map<String, Object?>> inspectSqliteFileTables(
  File dbFile, {
  String? sqlite3Path,
}) async {
  final sqlite3 = sqlite3Path ?? await findSqlite3Executable();
  if (sqlite3 == null) {
    throw StateError('未找到 sqlite3 工具，无法解析数据库；仍可直接导出 .db 文件。');
  }
  final masterRows = await _querySqliteRows(
    sqlite3,
    dbFile.path,
    "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;",
  );
  final tables = <Map<String, Object?>>[];
  for (final entry in masterRows) {
    final name = '${entry['name'] ?? ''}'.trim();
    if (name.isEmpty) continue;
    final quoted = quoteSqlIdent(name);
    final cols = await _querySqliteRows(
      sqlite3,
      dbFile.path,
      'PRAGMA table_info($quoted);',
    );
    var rowCount = 0;
    try {
      final countRows = await _querySqliteRows(
        sqlite3,
        dbFile.path,
        'SELECT COUNT(*) AS cnt FROM $quoted;',
      );
      rowCount = int.tryParse('${countRows.firstOrNull?['cnt'] ?? 0}') ?? 0;
    } catch (_) {}
    tables.add({
      'name': name,
      'type': '${entry['type'] ?? 'table'}',
      'rowCount': rowCount,
      'columns': cols
          .map(
            (c) => {
              'name': '${c['name'] ?? ''}',
              'type': '${c['type'] ?? ''}',
              'pk': '${c['pk'] ?? '0'}' != '0',
              'notnull': '${c['notnull'] ?? '0'}' != '0',
            },
          )
          .toList(),
    });
  }
  return {
    'file': dbFile.uri.pathSegments.last,
    'sizeBytes': await dbFile.length(),
    'tables': tables,
  };
}

Future<Map<String, Object?>> querySqliteFileTable(
  File dbFile,
  String tableName, {
  int limit = 50,
  int offset = 0,
  String? sqlite3Path,
}) async {
  final sqlite3 = sqlite3Path ?? await findSqlite3Executable();
  if (sqlite3 == null) {
    throw StateError('未找到 sqlite3 工具，无法查询表数据');
  }
  final safeLimit = limit.clamp(1, 500);
  final safeOffset = offset < 0 ? 0 : offset;
  final masterRows = await _querySqliteRows(
    sqlite3,
    dbFile.path,
    "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%';",
  );
  final allowed = masterRows.map((r) => '${r['name'] ?? ''}').toSet();
  if (!allowed.contains(tableName)) {
    throw ArgumentError('数据表不存在：$tableName');
  }
  final quoted = quoteSqlIdent(tableName);
  final cols = await _querySqliteRows(
    sqlite3,
    dbFile.path,
    'PRAGMA table_info($quoted);',
  );
  final colNames = cols.map((c) => '${c['name'] ?? ''}').toList();
  final countRows = await _querySqliteRows(
    sqlite3,
    dbFile.path,
    'SELECT COUNT(*) AS cnt FROM $quoted;',
  );
  final totalRows = int.tryParse('${countRows.firstOrNull?['cnt'] ?? 0}') ?? 0;
  final selectCols = colNames.isEmpty
      ? '*'
      : colNames
          .map(
            (name) =>
                "CASE WHEN typeof(${quoteSqlIdent(name)})='blob' THEN '<BLOB ' || length(${quoteSqlIdent(name)}) || ' B>' ELSE ${quoteSqlIdent(name)} END AS ${quoteSqlIdent(name)}",
          )
          .join(', ');
  final rows = await _querySqliteRows(
    sqlite3,
    dbFile.path,
    'SELECT $selectCols FROM $quoted LIMIT $safeLimit OFFSET $safeOffset;',
  );
  return {
    'table': tableName,
    'columns': cols
        .map(
          (c) => {
            'name': '${c['name'] ?? ''}',
            'type': '${c['type'] ?? ''}',
            'pk': '${c['pk'] ?? '0'}' != '0',
            'notnull': '${c['notnull'] ?? '0'}' != '0',
          },
        )
        .toList(),
    'columnNames': colNames,
    'totalRows': totalRows,
    'limit': safeLimit,
    'offset': safeOffset,
    'rows': rows,
  };
}

/// Pulls `databases/<dbName>` (and optional WAL/SHM sidecars) via `adb exec-out run-as`.
Future<({Directory dir, File dbFile})> pullAndroidDatabase(
  String adb,
  String serial,
  String packageName,
  String dbName,
) async {
  validateDatabaseFileName(dbName);
  final dir = await Directory.systemTemp.createTemp('device-center-sqlite-');
  try {
    Future<bool> pullFile(String remoteName, {required bool required}) async {
      final proc = await Process.start(adb, [
        '-s',
        serial,
        'exec-out',
        'run-as',
        packageName,
        'cat',
        'databases/$remoteName',
      ]);
      final target = File('${dir.path}/$remoteName');
      final sink = target.openWrite();
      var total = 0;
      var overflow = false;
      final stderrFuture = utf8.decoder.bind(proc.stderr).join();
      try {
        await for (final chunk in proc.stdout) {
          total += chunk.length;
          if (total > maxSqlitePullBytes) {
            overflow = true;
            proc.kill();
            break;
          }
          sink.add(chunk);
        }
      } finally {
        await sink.close();
      }
      final code = await proc.exitCode;
      final err = (await stderrFuture).trim();
      if (overflow) {
        throw ArgumentError('数据库文件超过 64 MiB 限制');
      }
      if (code != 0 || total == 0) {
        if (await target.exists()) await target.delete();
        if (required) {
          throw StateError(err.isEmpty ? '无法读取数据库文件 $remoteName' : err);
        }
        return false;
      }
      // Verify SQLite magic header on main file so `run-as` text error isn't mistaken for DB.
      if (required && total >= 16) {
        final header = await target.openRead(0, 16).fold<List<int>>(
          <int>[],
          (acc, bytes) => acc..addAll(bytes),
        );
        final magic = String.fromCharCodes(Uint8List.fromList(header));
        if (!magic.startsWith('SQLite format 3')) {
          final sample = utf8.decode(header, allowMalformed: true).trim();
          throw StateError('文件不是标准明文 SQLite 3 格式（可能已加密或不可读取）：$sample');
        }
      }
      return true;
    }

    await pullFile(dbName, required: true);
    await pullFile('$dbName-wal', required: false);
    await pullFile('$dbName-shm', required: false);
    return (dir: dir, dbFile: File('${dir.path}/$dbName'));
  } catch (_) {
    if (await dir.exists()) await dir.delete(recursive: true);
    rethrow;
  }
}
