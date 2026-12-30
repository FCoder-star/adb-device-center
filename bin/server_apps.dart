part of 'server.dart';

Future<List<T>> _mapConcurrent<I, T>(
  List<I> items,
  int concurrency,
  Future<T> Function(I item) task,
) async {
  if (items.isEmpty) return <T>[];
  final results = List<T?>.filled(items.length, null);
  var nextIndex = 0;
  final workerCount = concurrency < items.length ? concurrency : items.length;
  Future<void> worker() async {
    while (true) {
      final index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await task(items[index]);
    }
  }
  await Future.wait(List.generate(workerCount, (_) => worker()));
  return results.cast<T>();
}

Future<List<Map<String, Object?>>> _apps(String serial) async {
  if (_isIosSimulator(serial)) return _iosApps(serial);
  _validateSerial(serial);
  final adb = await _requireAdb();
  var result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'cmd',
    'package',
    'list',
    'packages',
    '-3',
    '-U',
    '-f',
    '-i',
  ]);
  if (result.exitCode != 0) {
    result = await _run(adb, [
      '-s',
      serial,
      'shell',
      'pm',
      'list',
      'packages',
      '-3',
      '-f',
    ]);
  }
  final parsed = <({String packageName, String? apkPath, String? installer, String? uid})>[];
  final withPathPattern = RegExp(
    r'^package:(.+?)=([A-Za-z0-9_.]+)(?:\s+installer=(\S+))?(?:\s+uid:(\d+))?$',
  );
  final simplePattern = RegExp(r'^package:([A-Za-z0-9_.]+)$');
  for (final line in (result.stdout as String).split('\n')) {
    final trimmed = line.trim();
    final match = withPathPattern.firstMatch(trimmed);
    if (match != null) {
      parsed.add((
        packageName: match.group(2)!,
        apkPath: match.group(1),
        installer: match.group(3),
        uid: match.group(4),
      ));
      continue;
    }
    final simple = simplePattern.firstMatch(trimmed);
    if (simple != null) {
      parsed.add((
        packageName: simple.group(1)!,
        apkPath: null,
        installer: null,
        uid: null,
      ));
    }
  }
  final apps = await _mapConcurrent(parsed, 8, (entry) async {
    Map<String, Object?> details = const {};
    try {
      details = await _appDetails(serial, entry.packageName);
    } catch (_) {}
    return <String, Object?>{
      'packageName': entry.packageName,
      'apkPath': entry.apkPath,
      'installer': entry.installer,
      'uid': entry.uid,
      'versionName': details['versionName'],
      'versionCode': details['versionCode'],
      'debuggable': details['debuggable'],
    };
  });
  apps.sort(
    (left, right) => (left['packageName'] as String).compareTo(
      right['packageName'] as String,
    ),
  );
  return apps;
}

Future<List<Map<String, Object?>>> _iosApps(String serial) async {
  final udid = _iosUdid(serial);
  final result = await _run('/usr/bin/xcrun', ['simctl', 'listapps', udid]);
  if (result.exitCode != 0) {
    throw StateError(
      (result.stderr as String).trim().isEmpty
          ? result.stdout as String
          : result.stderr as String,
    );
  }
  final decoded = await _plistToJson(result.stdout as String);
  if (decoded is! Map<String, dynamic>) {
    throw const FormatException('simctl 返回了无效的应用列表格式');
  }
  final root = decoded;
  final apps = <Map<String, Object?>>[];
  for (final entry in root.entries) {
    if (entry.value is! Map<String, dynamic>) continue;
    final item = entry.value as Map<String, dynamic>;
    final bundleId = (item['CFBundleIdentifier'] ?? entry.key).toString();
    final bundlePath = (item['Bundle'] ?? item['Path'] ?? '').toString();
    final appType = (item['ApplicationType'] ?? '').toString();
    if (appType != 'User' &&
        !bundlePath.contains('/Containers/Bundle/Application/')) {
      continue;
    }
    apps.add({
      'packageName': bundleId,
      'bundleId': bundleId,
      'displayName':
          item['CFBundleDisplayName'] ?? item['CFBundleName'] ?? bundleId,
      'versionName': item['CFBundleShortVersionString'],
      'versionCode': item['CFBundleVersion'],
      'apkPath': bundlePath,
      'bundlePath': bundlePath,
      'dataContainer': item['DataContainer'],
      'executable': item['CFBundleExecutable'],
      'uid': null,
      'debuggable': null,
      'platform': 'ios',
    });
  }
  apps.sort(
    (left, right) => (left['packageName'] as String).compareTo(
      right['packageName'] as String,
    ),
  );
  return apps;
}

Future<Map<String, Object?>> _appDetails(
  String serial,
  String packageName,
) async {
  if (_isIosSimulator(serial)) {
    final apps = await _iosApps(serial);
    return apps.firstWhere(
      (app) => app['packageName'] == packageName,
      orElse: () => throw StateError('未找到应用 $packageName'),
    );
  }
  _validateSerial(serial);
  _validatePackageName(packageName);
  final adb = await _requireAdb();
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'dumpsys',
    'package',
    packageName,
  ]);
  final output = result.stdout as String;
  String? find(String expression) =>
      RegExp(expression, multiLine: true).firstMatch(output)?.group(1)?.trim();
  return {
    'packageName': packageName,
    'versionName': find(r'\bversionName=([^\s]+)'),
    'versionCode': find(r'\bversionCode=(\d+)'),
    'debuggable':
        output.contains('DEBUGGABLE') || output.contains('debuggable=true'),
    'raw': output,
  };
}

Future<Map<String, Object?>> _appMemory(
  String serial,
  String packageName,
) async {
  if (_isIosSimulator(serial))
    throw UnsupportedError('iOS Simulator 暂不支持应用内存快照');
  _validateSerial(serial);
  _validatePackageName(packageName);
  final adb = await _requireAdb();
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'dumpsys',
    'meminfo',
    packageName,
  ]);
  final raw = result.stdout as String;
  int? read(String label) => int.tryParse(
    RegExp(
          '$label\\s*:?\\s*(\\d+)',
          caseSensitive: false,
        ).firstMatch(raw)?.group(1) ??
        '',
  );
  return {
    'totalPssKb': read('TOTAL PSS'),
    'totalRssKb': read('TOTAL RSS'),
    'javaHeapKb': read('Java Heap'),
    'nativeHeapKb': read('Native Heap'),
    'graphicsKb': read('Graphics'),
    'stackKb': read('Stack'),
    'raw': raw,
  };
}

Future<bool> _canRunAs(String adb, String serial, String packageName) async =>
    (await _run(adb, [
      '-s',
      serial,
      'shell',
      'run-as',
      packageName,
      'id',
    ])).exitCode ==
    0;

Future<Map<String, Object?>> _preferences(
  String serial,
  String packageName,
) async {
  if (_isIosSimulator(serial))
    return {
      'available': false,
      'reason': 'iOS 使用 plist 与应用自定义存储；请在“文件”中查看允许的沙盒目录。',
    };
  _validateSerial(serial);
  _validatePackageName(packageName);
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName))
    return {
      'available': false,
      'reason': '此应用不可使用 run-as；通常只有 debuggable 包可读取 SharedPreferences。',
    };
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'run-as',
    packageName,
    'find',
    'shared_prefs',
    '-maxdepth',
    '1',
    '-type',
    'f',
    '-name',
    '*.xml',
  ]);
  return {
    'available': true,
    'files': (result.stdout as String)
        .split('\n')
        .map((item) => item.trim().split('/').last)
        .where((item) => item.endsWith('.xml'))
        .toList(),
  };
}

Future<Map<String, Object?>> _preferenceFile(
  String serial,
  String packageName,
  String file,
) async {
  if (_isIosSimulator(serial))
    throw UnsupportedError('iOS 不使用 Android SharedPreferences XML');
  _validateSerial(serial);
  _validatePackageName(packageName);
  if (!RegExp(r'^[A-Za-z0-9_.-]+\.xml$').hasMatch(file))
    throw ArgumentError('Preferences 文件名无效');
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName))
    throw StateError('此应用不可使用 run-as');
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'run-as',
    packageName,
    'cat',
    'shared_prefs/$file',
  ]);
  final xml = result.stdout as String;
  final entries = <Map<String, String>>[];
  for (final match in RegExp(
    r'<(string|boolean|int|long|float)\s+name="([^"]+)"(?:\s+value="([^"]*)")?[^>]*>(.*?)</(?:string|boolean|int|long|float)>|<(boolean|int|long|float)\s+name="([^"]+)"\s+value="([^"]*)"\s*/>',
    dotAll: true,
  ).allMatches(xml)) {
    final type = match.group(1) ?? match.group(5)!;
    final key = match.group(2) ?? match.group(6)!;
    final value = match.group(1) == 'string'
        ? match.group(4)!
        : (match.group(3) ?? match.group(7) ?? '');
    entries.add({'type': type, 'key': key, 'value': value});
  }
  return {'file': file, 'xml': xml, 'entries': entries};
}

Future<Map<String, Object?>> _databases(
  String serial,
  String packageName,
) async {
  if (_isIosSimulator(serial)) {
    return {
      'available': false,
      'reason': 'SQLite run-as 查看仅支持 Android；iOS 模拟器请在「文件」中访问沙盒目录。',
    };
  }
  _validateSerial(serial);
  _validatePackageName(packageName);
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName)) {
    return {
      'available': false,
      'reason': '此应用不可使用 run-as；通常只有 debuggable 包可只读查看 SQLite 数据库。',
    };
  }
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'run-as',
    packageName,
    'find',
    'databases',
    '-maxdepth',
    '1',
    '-type',
    'f',
  ]);
  return {
    'available': true,
    'files': parseDatabaseFileList(result.stdout as String),
  };
}

Future<Map<String, Object?>> _databaseTables(
  String serial,
  String packageName,
  String dbName,
) async {
  if (_isIosSimulator(serial)) throw UnsupportedError('仅支持 Android');
  _validateSerial(serial);
  _validatePackageName(packageName);
  validateDatabaseFileName(dbName);
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName)) {
    throw StateError('此应用不可使用 run-as');
  }
  final pulled = await pullAndroidDatabase(adb, serial, packageName, dbName);
  try {
    return await inspectSqliteFileTables(pulled.dbFile);
  } finally {
    if (await pulled.dir.exists()) await pulled.dir.delete(recursive: true);
  }
}

Future<Map<String, Object?>> _databaseRows(
  String serial,
  String packageName,
  String dbName,
  String tableName, {
  int limit = 50,
  int offset = 0,
}) async {
  if (_isIosSimulator(serial)) throw UnsupportedError('仅支持 Android');
  _validateSerial(serial);
  _validatePackageName(packageName);
  validateDatabaseFileName(dbName);
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName)) {
    throw StateError('此应用不可使用 run-as');
  }
  final pulled = await pullAndroidDatabase(adb, serial, packageName, dbName);
  try {
    return await querySqliteFileTable(
      pulled.dbFile,
      tableName,
      limit: limit,
      offset: offset,
    );
  } finally {
    if (await pulled.dir.exists()) await pulled.dir.delete(recursive: true);
  }
}

Future<void> _exportDatabase(
  HttpRequest request,
  String serial,
  String packageName,
  String dbName,
) async {
  if (_isIosSimulator(serial)) throw UnsupportedError('仅支持 Android');
  _validateSerial(serial);
  _validatePackageName(packageName);
  validateDatabaseFileName(dbName);
  final format = request.uri.queryParameters['format'] ?? 'db';
  final table = request.uri.queryParameters['table'] ?? '';
  final adb = await _requireAdb();
  if (!await _canRunAs(adb, serial, packageName)) {
    throw StateError('此应用不可使用 run-as');
  }
  final pulled = await pullAndroidDatabase(adb, serial, packageName, dbName);
  try {
    request.response.headers.set('cache-control', 'no-store');
    if (format == 'csv') {
      if (table.isEmpty) throw ArgumentError('请指定要导出的表名');
      final queried = await querySqliteFileTable(
        pulled.dbFile,
        table,
        limit: 500,
        offset: 0,
      );
      final columns = (queried['columnNames'] as List).cast<String>();
      final rows = (queried['rows'] as List).cast<Map<String, Object?>>();
      final csv = formatRowsAsCsv(columns, rows);
      final safeName = '${dbName}_$table'.replaceAll(RegExp(r'[^A-Za-z0-9_.-]+'), '_');
      request.response.headers.contentType =
          ContentType('text', 'csv', charset: 'utf-8');
      request.response.headers
          .set('content-disposition', 'attachment; filename="$safeName.csv"');
      request.response.write(csv);
      await request.response.close();
      return;
    }
    if (format != 'db') throw ArgumentError('仅支持 db 或 csv 导出格式');
    request.response.headers.contentType = ContentType.binary;
    request.response.headers
        .set('content-disposition', 'attachment; filename="$dbName"');
    await request.response.addStream(pulled.dbFile.openRead());
    await request.response.close();
  } finally {
    if (await pulled.dir.exists()) await pulled.dir.delete(recursive: true);
  }
}

Future<Map<String, Object?>> _appAction(
  Map<String, dynamic> body,
  String serial,
  String packageName,
) async {
  if (_isIosSimulator(serial)) {
    _validatePackageName(packageName);
    final udid = _iosUdid(serial);
    final action = body['action'] as String?;
    final arguments = switch (action) {
      'launch' => ['simctl', 'launch', udid, packageName],
      'forceStop' => ['simctl', 'terminate', udid, packageName],
      'uninstall' => ['simctl', 'uninstall', udid, packageName],
      _ => throw ArgumentError('iOS Simulator 不支持该应用操作'),
    };
    final result = await _run(
      '/usr/bin/xcrun',
      arguments,
      timeout: const Duration(minutes: 1),
    );
    return {
      'action': action,
      'stdout': result.stdout.toString(),
      'stderr': result.stderr.toString(),
      'exitCode': result.exitCode,
    };
  }
  _validateSerial(serial);
  _validatePackageName(packageName);
  final action = body['action'] as String?;
  final adb = await _requireAdb();
  final arguments = switch (action) {
    'launch' => ['-s', serial, 'shell', 'monkey', '-p', packageName, '1'],
    'forceStop' => ['-s', serial, 'shell', 'am', 'force-stop', packageName],
    'clearData' => ['-s', serial, 'shell', 'pm', 'clear', packageName],
    'uninstall' => ['-s', serial, 'uninstall', packageName],
    _ => throw ArgumentError('不允许执行该应用操作'),
  };
  final result = await _run(
    adb,
    arguments,
    timeout: const Duration(minutes: 1),
  );
  return {
    'action': action,
    'stdout': result.stdout.toString(),
    'stderr': result.stderr.toString(),
    'exitCode': result.exitCode,
  };
}

Future<Map<String, Object?>> _deepLink(
  Map<String, dynamic> body,
  String serial,
) async {
  if (_isIosSimulator(serial)) {
    final url = body['url'] as String?;
    if (url == null || url.isEmpty || RegExp(r'[\r\n\x00]').hasMatch(url)) {
      throw ArgumentError('请输入有效 Deep Link');
    }
    final uri = Uri.tryParse(url);
    if (uri == null || !uri.hasScheme)
      throw ArgumentError('Deep Link 必须包含 URL Scheme');
    final arguments = ['simctl', 'openurl', _iosUdid(serial), url];
    final result = await _run('/usr/bin/xcrun', arguments);
    return {
      'success': result.exitCode == 0,
      'command': ['xcrun', ...arguments].join(' '),
      'stdout': result.stdout,
      'stderr': result.stderr,
    };
  }
  _validateSerial(serial);
  final url = body['url'] as String?;
  final action = body['action'] as String? ?? 'android.intent.action.VIEW';
  final packageName = body['packageName'] as String?;
  if (url == null || url.isEmpty || RegExp(r'[\r\n\x00]').hasMatch(url))
    throw ArgumentError('请输入有效 Deep Link');
  if (!RegExp(r'^[A-Za-z0-9._]+$').hasMatch(action))
    throw ArgumentError('Intent Action 无效');
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final adb = await _requireAdb();
  final arguments = [
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-W',
    '-a',
    action,
    '-d',
    _shellQuote(url),
    if (packageName != null && packageName.isNotEmpty) ...['-p', packageName],
  ];
  final result = await _run(adb, arguments);
  final output = result.stdout.toString();
  String? find(String pattern) =>
      RegExp(pattern, multiLine: true).firstMatch(output)?.group(1)?.trim();
  return {
    'command': ['adb', ...arguments].join(' '),
    'stdout': output,
    'stderr': result.stderr.toString(),
    'exitCode': result.exitCode,
    'status':
        find(r'^Status: (.+)$') ?? (result.exitCode == 0 ? '启动成功' : '启动失败'),
    'activity': find(r'^Activity: (.+)$'),
    'totalTime': find(r'^TotalTime: (.+)$'),
    'waitTime': find(r'^WaitTime: (.+)$'),
  };
}

String _shellQuote(String value) => "'${value.replaceAll("'", r"'\''")}'";

Future<Map<String, Object?>> _inputText(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final text = body['text'] as String?;
  if (text == null ||
      text.isEmpty ||
      text.length > 4000 ||
      text.contains('\u0000') ||
      text.contains('\n') ||
      text.contains('\r'))
    throw ArgumentError('请输入 1 到 4000 个字符的单行文本');
  final adb = await _requireAdb();
  final isAscii = RegExp(r'^[\x20-\x7E]+$').hasMatch(text);
  if (!isAscii) {
    final keyboard = await _run(adb, [
      '-s',
      serial,
      'shell',
      'pm',
      'path',
      'com.android.adbkeyboard',
    ]);
    if (keyboard.exitCode != 0 || (keyboard.stdout as String).trim().isEmpty) {
      return {
        'success': false,
        'requiresAdbKeyboard': true,
        'message':
            'Android 原生 input text 无法可靠输入中文、Emoji 等 Unicode 文本。请在设备安装并启用 ADB Keyboard（包名 com.android.adbkeyboard）后重试。',
      };
    }
    final command =
        'am broadcast -a ADB_INPUT_TEXT --es msg ${_shellQuote(text)}';
    final result = await _run(adb, ['-s', serial, 'shell', command]);
    return {
      'success': result.exitCode == 0,
      'method': 'ADB Keyboard',
      'command': 'adb -s ${_shellQuote(serial)} shell ${_shellQuote(command)}',
      'stdout': result.stdout,
      'stderr': result.stderr,
      'exitCode': result.exitCode,
    };
  }
  final command = 'input text ${_shellQuote(text.replaceAll(' ', '%s'))}';
  final result = await _run(adb, ['-s', serial, 'shell', command]);
  return {
    'success': result.exitCode == 0,
    'method': 'Android input text',
    'command': 'adb -s ${_shellQuote(serial)} shell ${_shellQuote(command)}',
    'stdout': result.stdout,
    'stderr': result.stderr,
    'exitCode': result.exitCode,
  };
}

Future<Map<String, Object?>> _openSettings(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final target = body['target'] as String?;
  final packageName = body['packageName'] as String?;
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final action = switch (target) {
    'appDetails' => 'android.settings.APPLICATION_DETAILS_SETTINGS',
    'notifications' => 'android.settings.APP_NOTIFICATION_SETTINGS',
    'location' => 'android.settings.LOCATION_SOURCE_SETTINGS',
    'battery' => 'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS',
    'developer' => 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS',
    _ => throw ArgumentError('不支持的系统设置入口'),
  };
  if ((target == 'appDetails' || target == 'notifications') &&
      (packageName == null || packageName.isEmpty))
    throw ArgumentError('请选择目标应用');
  final args = [
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-W',
    '-a',
    action,
    if (target == 'appDetails') ...['-d', 'package:$packageName'],
    if (target == 'notifications') ...[
      '--es',
      'android.provider.extra.APP_PACKAGE',
      packageName!,
    ],
  ];
  final adb = await _requireAdb();
  final result = await _run(adb, args);
  return {
    'success': result.exitCode == 0,
    'command': ['adb', ...args].join(' '),
    'stdout': result.stdout,
    'stderr': result.stderr,
    'exitCode': result.exitCode,
  };
}

Future<Map<String, Object?>> _settingsOpen(Map<String, dynamic> body) async {
  final serial = body['serial'] as String?;
  final target = body['target'] as String?;
  final packageName = body['packageName'] as String?;
  if (serial == null) throw ArgumentError('设备序列号无效');
  _validateSerial(serial);
  if (target == 'advertisingId') return _openAdvertisingSettings(serial);
  final action = {
    'app': 'android.settings.APPLICATION_DETAILS_SETTINGS',
    'notifications': 'android.settings.APP_NOTIFICATION_SETTINGS',
    'location': 'android.settings.LOCATION_SOURCE_SETTINGS',
    'battery': 'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS',
    'developer': 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS',
    'display': 'android.settings.DISPLAY_SETTINGS',
    'accessibility': 'android.settings.ACCESSIBILITY_SETTINGS',
    'input': 'android.settings.INPUT_METHOD_SETTINGS',
    'permissions': 'android.intent.action.MANAGE_APP_PERMISSIONS',
    'storage': 'android.settings.INTERNAL_STORAGE_SETTINGS',
  }[target];
  if (action == null) throw ArgumentError('不支持的系统设置入口');
  if ((target == 'app' ||
          target == 'notifications' ||
          target == 'permissions') &&
      (packageName == null || packageName.isEmpty))
    throw ArgumentError('请选择目标应用');
  if (packageName != null && packageName.isNotEmpty)
    _validatePackageName(packageName);
  final args = [
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-W',
    '-a',
    action,
    if (target == 'app') ...['-d', 'package:${packageName!}'],
    if (target == 'notifications') ...[
      '--es',
      'android.provider.extra.APP_PACKAGE',
      packageName!,
    ],
    if (target == 'permissions') ...[
      '--es',
      'android.intent.extra.PACKAGE_NAME',
      packageName!,
    ],
  ];
  final result = await _run(await _requireAdb(), args);
  return {
    'success': result.exitCode == 0,
    'command': ['adb', ...args].join(' '),
    'stdout': result.stdout,
    'stderr': result.stderr,
  };
}

Future<Map<String, Object?>> _openAdvertisingSettings(String serial) async {
  if (_isIosSimulator(serial)) throw UnsupportedError('Google 广告设置仅支持 Android');
  final adb = await _requireAdb();
  final installed = await _run(adb, ['-s', serial, 'shell', 'pm', 'path', 'com.google.android.gms']);
  if (installed.exitCode != 0 || !installed.stdout.toString().contains('package:')) {
    return {'success': false, 'stderr': '未检测到 Google Play 服务，或设备未连接。此设备可能没有 Google 广告 ID 设置。'};
  }
  final attempts = <String>[];
  final destinations = <List<String>>[
    ['-a', 'com.google.android.gms.settings.ADS_PRIVACY', '-p', 'com.google.android.gms'],
    ['-n', 'com.google.android.gms/com.google.android.gms.ads.settings.AdsSettingsActivity'],
    ['-a', 'com.google.android.gms.settings.GOOGLE_SETTINGS', '-p', 'com.google.android.gms'],
  ];
  for (var index = 0; index < destinations.length; index++) {
    final args = ['-s', serial, 'shell', 'am', 'start', '-W', ...destinations[index]];
    final result = await _run(adb, args);
    final output = '${result.stdout}\n${result.stderr}'.trim();
    attempts.add(output);
    final failed = RegExp(r'Error:|Error type|Exception|Permission Denial|unable to resolve', caseSensitive: false).hasMatch(output);
    if (result.exitCode == 0 && !failed) {
      return {
        'success': true,
        'message': index == 2
            ? '此版本无法直达广告设置，已打开 Google 设置。请进入「所有服务 → 广告」（部分版本直接显示「广告」）。'
            : '已打开 Google 广告设置。能否显示 GAID 取决于系统版本，部分版本仅提供重置或删除入口。',
        'stdout': output,
        'command': ['adb', ...args].join(' '),
      };
    }
  }
  return {'success': false, 'stderr': '此设备未开放可跳转的 Google 广告设置入口。请在手机手动进入「设置 → Google → 所有服务 → 广告」。\n${attempts.join('\n')}'};
}

Future<Map<String, Object?>> _quickActions(String serial) async {
  _validateSerial(serial);
  final adb = await _requireAdb();
  Future<String> read(List<String> args) async =>
      (await _run(adb, ['-s', serial, 'shell', ...args])).stdout as String;
  final values = await Future.wait([
    read(['media', 'volume', '--stream', '3', '--get']),
    read(['settings', 'get', 'system', 'accelerometer_rotation']),
    read(['settings', 'get', 'system', 'user_rotation']),
  ]);
  final volume = RegExp(
    r'volume is\s*(\d+)',
    caseSensitive: false,
  ).firstMatch(values[0])?.group(1);
  final maximum = RegExp(r'\[0\.\.(\d+)\]').firstMatch(values[0])?.group(1);
  return {
    'isEmulator': serial.startsWith('emulator-'),
    'volume': int.tryParse(volume ?? '') ?? 0,
    'maxVolume': int.tryParse(maximum ?? '') ?? 25,
    'autoRotate': values[1].trim() == '1',
    'rotation': int.tryParse(values[2].trim()) ?? 0,
  };
}

Future<Map<String, Object?>> _runQuickAction(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final action = body['action'] as String?;
  if (action == null) throw ArgumentError('快捷操作无效');
  final adb = await _requireAdb();
  List<String> args;
  switch (action) {
    case 'volume':
      final value = body['value'];
      final volume = value is num ? value.toInt() : int.tryParse('$value');
      if (volume == null || volume < 0 || volume > 25)
        throw ArgumentError('音量范围为 0 到 25');
      args = [
        '-s',
        serial,
        'shell',
        'media',
        'volume',
        '--stream',
        '3',
        '--set',
        '$volume',
      ];
    case 'wake':
      args = ['-s', serial, 'shell', 'input', 'keyevent', '224'];
    case 'sleep':
      args = ['-s', serial, 'shell', 'input', 'keyevent', '223'];
    case 'rotation':
      final mode = body['mode'] as String?;
      final rotation = {
        'portrait': '0',
        'landscape': '1',
        'reversePortrait': '2',
        'reverseLandscape': '3',
      }[mode];
      if (mode == 'auto') {
        args = [
          '-s',
          serial,
          'shell',
          'settings',
          'put',
          'system',
          'accelerometer_rotation',
          '1',
        ];
      } else if (rotation != null) {
        final lock = await _run(adb, [
          '-s',
          serial,
          'shell',
          'settings',
          'put',
          'system',
          'accelerometer_rotation',
          '0',
        ]);
        if (lock.exitCode != 0)
          return {
            'success': false,
            'stdout': lock.stdout,
            'stderr': lock.stderr,
          };
        args = [
          '-s',
          serial,
          'shell',
          'settings',
          'put',
          'system',
          'user_rotation',
          rotation,
        ];
      } else {
        throw ArgumentError('旋转模式无效');
      }
    case 'emulatorCall':
    case 'emulatorSms':
      if (!serial.startsWith('emulator-'))
        throw ArgumentError('模拟来电和短信仅支持 Android 模拟器');
      final number = body['number'] as String?;
      if (number == null || !RegExp(r'^\+?[0-9]{3,20}$').hasMatch(number))
        throw ArgumentError('号码格式无效');
      if (action == 'emulatorCall') {
        args = ['-s', serial, 'emu', 'gsm', 'call', number];
      } else {
        final message = body['message'] as String? ?? '';
        if (message.isEmpty || message.length > 480)
          throw ArgumentError('短信内容需为 1 到 480 个字符');
        args = ['-s', serial, 'emu', 'sms', 'send', number, message];
      }
    default:
      throw ArgumentError('不支持的快捷操作');
  }
  final result = await _run(adb, args);
  return {
    'success': result.exitCode == 0,
    'stdout': result.stdout,
    'stderr': result.stderr,
  };
}

Future<Map<String, Object?>> _stayAwake(String serial) async {
  _validateSerial(serial);
  final result = await _run(await _requireAdb(), [
    '-s',
    serial,
    'shell',
    'settings',
    'get',
    'global',
    'stay_on_while_plugged_in',
  ]);
  final raw = (result.stdout as String).trim();
  return {
    'success': result.exitCode == 0,
    'mask': int.tryParse(raw),
    'raw': raw,
    'stderr': result.stderr,
  };
}

Future<Map<String, Object?>> _setStayAwake(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  final mode = body['mode'] as String?;
  final mask = switch (mode) {
    'off' => 0,
    'usbAc' => 3,
    'any' => 7,
    _ => throw ArgumentError('不支持的充电常亮模式'),
  };
  final adb = await _requireAdb();
  final primary = await _run(adb, [
    '-s',
    serial,
    'shell',
    'settings',
    'put',
    'global',
    'stay_on_while_plugged_in',
    '$mask',
  ]);
  if (primary.exitCode == 0)
    return {
      'success': true,
      'method': 'settings global',
      'mask': mask,
      'stdout': primary.stdout,
      'stderr': primary.stderr,
    };
  final fallback = await _run(adb, [
    '-s',
    serial,
    'shell',
    'svc',
    'power',
    'stayon',
    mask == 0 ? 'false' : 'true',
  ]);
  return {
    'success': fallback.exitCode == 0,
    'method': 'svc power stayon (兼容回退)',
    'mask': mask,
    'stdout': fallback.stdout,
    'stderr': fallback.stderr.isNotEmpty ? fallback.stderr : primary.stderr,
    'fallback': true,
  };
}

