part of 'server.dart';

bool _isIosSimulator(String id) => id.startsWith(_iosSimulatorPrefix);
bool _isIosPhysicalDevice(String id) => id.startsWith(_iosDevicePrefix);

String _iosUdid(String id) {
  if (!_isIosSimulator(id)) throw ArgumentError('iOS Simulator 设备 ID 无效');
  final udid = id.substring(_iosSimulatorPrefix.length);
  if (!RegExp(r'^[A-Fa-f0-9-]{36}$').hasMatch(udid)) {
    throw ArgumentError('iOS Simulator UDID 无效');
  }
  return udid;
}

Map<String, bool> _androidCapabilities({required bool isEmulator}) => {
  'hardwareInspection': true,
  'apps': true,
  'logs': true,
  'crashRecovery': true,
  'deepLink': true,
  'screenshot': true,
  'screenRecording': true,
  'sharedFiles': true,
  'sandboxFiles': false,
  'inputText': true,
  'quickActions': true,
  'settings': true,
  'clipboard': isEmulator,
};

const _iosSimulatorCapabilities = <String, bool>{
  'hardwareInspection': false,
  'apps': true,
  'logs': true,
  'crashRecovery': false,
  'deepLink': true,
  'screenshot': true,
  'screenRecording': true,
  'sharedFiles': false,
  'sandboxFiles': true,
  'inputText': false,
  'quickActions': false,
  'settings': false,
  'clipboard': true,
};

// Physical-device commands use CoreDevice rather than simctl. Keep every
// unverified operation disabled so a detected phone cannot enter an Android or
// Simulator command path.
const _iosPhysicalDeviceCapabilities = <String, bool>{
  'hardwareInspection': false,
  'apps': false,
  'logs': false,
  'crashRecovery': false,
  'deepLink': false,
  'screenshot': false,
  'screenRecording': false,
  'sharedFiles': false,
  'sandboxFiles': false,
  'inputText': false,
  'quickActions': false,
  'settings': false,
  'clipboard': false,
};


Future<Map<String, Object?>> _health() async {
  final adb = await _findExecutable('adb');
  final emulator = await _findEmulator();
  final simctl = await _simctlAvailable();
  final devicectl = await _devicectlAvailable();
  return {
    'adbPath': adb,
    'emulatorPath': emulator,
    'ready': adb != null || simctl || devicectl,
    'arch': _runtimePaths.hostArch,
    'bundleMode': _runtimePaths.isAppBundle,
    'platforms': {
      'android': {
        'ready': adb != null,
        'adbPath': adb,
        'emulatorPath': emulator,
      },
      'iosSimulator': {
        'ready': simctl,
        'xcrunPath': simctl ? '/usr/bin/xcrun' : null,
      },
      'iosPhysical': {
        'ready': devicectl,
        'xcrunPath': devicectl ? '/usr/bin/xcrun' : null,
      },
    },
  };
}

Future<List<Map<String, Object?>>> _safeDeviceProbe(
  String label,
  Future<List<Map<String, Object?>>> Function() probe,
) async {
  try {
    return await probe();
  } catch (error) {
    stderr.writeln('[devices] $label 扫描失败：$error');
    return const [];
  }
}

Future<List<Map<String, Object?>>> _devices() async {
  final results = await Future.wait([
    _safeDeviceProbe('Android', _androidDevices),
    _safeDeviceProbe('iOS Simulator', _iosSimulatorDevices),
    _safeDeviceProbe('iOS Physical', _iosPhysicalDevices),
  ]);
  return [...results[0], ...results[1], ...results[2]];
}

Future<List<Map<String, Object?>>> _androidDevices() async {
  final adb = await _findExecutable('adb');
  if (adb == null) return [];
  final result = await _run(adb, const ['devices', '-l']);
  if (result.exitCode != 0) {
    stderr.writeln('[devices] adb devices 失败（${result.exitCode}）：${result.stderr}');
    return [];
  }
  final rawLines = (result.stdout as String)
      .split('\n')
      .skip(1)
      .map((line) => line.trim().split(RegExp(r'\s+')))
      .where((parts) => parts.length >= 2 && parts.first.isNotEmpty)
      .toList();
  return Future.wait(
    rawLines.map((parts) async {
      final serial = parts.first;
      final state = parts[1];
      final attributes = <String, String>{};
      for (final part in parts.skip(2)) {
        final separator = part.indexOf(':');
        if (separator > 0) {
          attributes[part.substring(0, separator)] = part.substring(
            separator + 1,
          );
        }
      }
      final isReady = state == 'device';
      var properties = <String, String>{};
      if (isReady) {
        try {
          properties = await _getProperties(adb, serial);
        } catch (error) {
          stderr.writeln('[devices] 读取 $serial 属性失败：$error');
        }
      }
      final emulatorScore =
          (serial.startsWith('emulator-') ? 40 : 0) +
          (properties['ro.kernel.qemu'] == '1' ? 40 : 0) +
          (properties['ro.boot.qemu'] == '1' ? 30 : 0);
      final isEmulator = emulatorScore >= 40;
      String? avdName;
      if (isReady && isEmulator) {
        try {
          avdName = properties['ro.boot.qemu.avd_name'] ??
              await _getEmulatorAvdName(adb, serial);
        } catch (_) {}
      }
      return <String, Object?>{
        'serial': serial,
        'state': state,
        'model':
            attributes['model'] ?? properties['ro.product.model'] ?? '未知设备',
        'product': attributes['product'] ?? properties['ro.product.device'],
        'transport': attributes['transport_id'],
        'connectionKind': androidConnectionKind(serial, emulator: isEmulator),
        'physicalId':
            [properties['ro.serialno'], properties['ro.boot.serialno']]
                .whereType<String>()
                .where((value) => value.isNotEmpty && value != 'unknown')
                .firstOrNull ??
            serial,
        'isEmulator': isEmulator,
        'emulatorConfidence': emulatorScore,
        'avdName': avdName,
        'androidVersion': properties['ro.build.version.release'],
        'osVersion': properties['ro.build.version.release'],
        'sdk': properties['ro.build.version.sdk'],
        'abi': properties['ro.product.cpu.abilist'],
        'platform': 'android',
        'kind': isEmulator ? 'emulator' : 'physical',
        'capabilities': _androidCapabilities(isEmulator: isEmulator),
      };
    }),
  );
}

Future<List<Map<String, Object?>>> _iosSimulatorDevices({
  bool includeShutdown = false,
}) async {
  if (!await _simctlAvailable()) return [];
  final result = await _run('/usr/bin/xcrun', const [
    'simctl',
    'list',
    'devices',
    '--json',
  ]);
  if (result.exitCode != 0) return [];
  final Object? decoded;
  try {
    decoded = jsonDecode(result.stdout as String);
  } catch (_) {
    return [];
  }
  if (decoded is! Map<String, dynamic>) return [];
  final rawDevices = decoded['devices'];
  if (rawDevices is! Map<String, dynamic>) return [];
  var architecture = _runtimePaths.hostArch;
  try {
    final uname = (await _run('/usr/bin/uname', const ['-m']))
        .stdout
        .toString()
        .trim();
    if (uname.isNotEmpty) architecture = uname;
  } catch (_) {}
  final entries = <Map<String, Object?>>[];
  for (final runtimeEntry in rawDevices.entries) {
    if (!runtimeEntry.key.contains('.iOS-')) continue;
    final list = runtimeEntry.value;
    if (list is! List<dynamic>) continue;
    final version = runtimeEntry.key.split('.iOS-').last.replaceAll('-', '.');
    for (final raw in list) {
      if (raw is! Map<String, dynamic>) continue;
      final device = raw;
      if (device['isAvailable'] != true) continue;
      final udid = device['udid']?.toString() ?? '';
      if (udid.isEmpty) continue;
      final booted = device['state'] == 'Booted';
      if (!includeShutdown && !booted) continue;
      entries.add({
        'serial': '$_iosSimulatorPrefix$udid',
        'nativeId': udid,
        'state': booted ? 'device' : 'shutdown',
        'model': device['name']?.toString() ?? 'iOS Simulator',
        'product': device['deviceTypeIdentifier'],
        'transport': 'CoreSimulator',
        'isEmulator': true,
        'emulatorConfidence': 100,
        'avdName': device['name'],
        'androidVersion': null,
        'osVersion': version,
        'sdk': null,
        'abi': architecture.isEmpty ? null : architecture,
        'platform': 'ios',
        'kind': 'simulator',
        'runtime': runtimeEntry.key,
        'dataPath': device['dataPath'],
        'capabilities': _iosSimulatorCapabilities,
      });
    }
  }
  entries.sort((left, right) {
    final state = (left['state'] == 'device' ? 0 : 1).compareTo(
      right['state'] == 'device' ? 0 : 1,
    );
    return state != 0
        ? state
        : (left['model'] as String).compareTo(right['model'] as String);
  });
  return entries;
}

Future<List<Map<String, Object?>>> _iosPhysicalDevices() async {
  if (!await _devicectlAvailable()) return [];
  final temporary = await Directory.systemTemp.createTemp(
    'adb-device-center-devicectl-',
  );
  final output = File('${temporary.path}${Platform.pathSeparator}devices.json');
  try {
    final result = await _run('/usr/bin/xcrun', [
      'devicectl',
      '--quiet',
      '--timeout',
      '5',
      '--json-output',
      output.path,
      'list',
      'devices',
    ], timeout: const Duration(seconds: 10));
    if (result.exitCode != 0 || !await output.exists()) return [];
    final Object? decoded;
    try {
      decoded = jsonDecode(await output.readAsString());
    } catch (_) {
      return [];
    }
    if (decoded is! Map<String, dynamic>) return [];
    final resultRoot = decoded['result'];
    if (resultRoot is! Map<String, dynamic>) return [];
    final rawDevices = resultRoot['devices'];
    if (rawDevices is! List<dynamic>) return [];

    final entries = <Map<String, Object?>>[];
    for (final raw in rawDevices) {
      if (raw is! Map<String, dynamic>) continue;
      final hardware = raw['hardwareProperties'];
      final properties = raw['deviceProperties'];
      final connection = raw['connectionProperties'];
      if (hardware is! Map<String, dynamic> ||
          properties is! Map<String, dynamic> ||
          connection is! Map<String, dynamic>) {
        continue;
      }
      if (hardware['platform']?.toString() != 'iOS' ||
          hardware['reality']?.toString() != 'physical') {
        continue;
      }
      final identifier = raw['identifier']?.toString() ?? '';
      final udid = hardware['udid']?.toString() ?? '';
      if (identifier.isEmpty || udid.isEmpty) continue;
      final pairingState = connection['pairingState']?.toString();
      final tunnelState = connection['tunnelState']?.toString();
      final connected = tunnelState == 'connected';
      final cpu = hardware['cpuType'];
      final cpuName = cpu is Map<String, dynamic>
          ? cpu['name']?.toString()
          : null;
      final version = properties['osVersionNumber']?.toString();
      final build = properties['osBuildUpdate']?.toString();
      entries.add({
        'serial': '$_iosDevicePrefix$identifier',
        'nativeId': udid,
        'coreDeviceIdentifier': identifier,
        'state': connected && pairingState == 'paired' ? 'device' : 'offline',
        'model':
            hardware['marketingName']?.toString() ??
            properties['name']?.toString() ??
            'iPhone',
        'deviceName': properties['name']?.toString(),
        'product': hardware['productType']?.toString(),
        'transport': connection['transportType']?.toString(),
        'pairingState': pairingState,
        'tunnelState': tunnelState,
        'developerModeStatus': properties['developerModeStatus']?.toString(),
        'isEmulator': false,
        'emulatorConfidence': 0,
        'avdName': null,
        'androidVersion': null,
        'osVersion': [
          if (version != null && version.isNotEmpty) version,
          if (build != null && build.isNotEmpty) '($build)',
        ].join(' '),
        'sdk': null,
        'abi': cpuName,
        'platform': 'ios',
        'kind': 'physical',
        'capabilities': _iosPhysicalDeviceCapabilities,
      });
    }
    entries.sort((left, right) {
      final state = (left['state'] == 'device' ? 0 : 1).compareTo(
        right['state'] == 'device' ? 0 : 1,
      );
      if (state != 0) return state;
      return (left['deviceName'] ?? left['model']).toString().compareTo(
        (right['deviceName'] ?? right['model']).toString(),
      );
    });
    return entries;
  } on FormatException {
    return [];
  } finally {
    if (await temporary.exists()) await temporary.delete(recursive: true);
  }
}

Future<String?> _getEmulatorAvdName(String adb, String serial) async {
  final result = await _run(adb, ['-s', serial, 'emu', 'avd', 'name']);
  if (result.exitCode != 0) return null;
  final lines = (result.stdout as String)
      .split('\n')
      .map((line) => line.trim())
      .where((line) => line.isNotEmpty && line != 'OK')
      .toList();
  return lines.isEmpty ? null : lines.first;
}

Future<Map<String, String>> _getProperties(String adb, String serial) async {
  final result = await _run(adb, ['-s', serial, 'shell', 'getprop']);
  final properties = <String, String>{};
  for (final match in RegExp(
    r'^\[([^\]]+)\]: \[(.*)\]$',
    multiLine: true,
  ).allMatches(result.stdout as String)) {
    properties[match.group(1)!] = match.group(2)!;
  }
  return properties;
}


Future<Map<String, Object?>> _emulators() async {
  final emulator = await _findEmulator();
  final avds = <String>[];
  if (emulator != null) {
    final result = await _run(emulator, const ['-list-avds']);
    avds.addAll(
      (result.stdout as String)
          .split('\n')
          .map((item) => item.trim())
          .where((item) => item.isNotEmpty),
    );
  }
  final iosAvailable = await _simctlAvailable();
  final iosDevices = iosAvailable
      ? await _iosSimulatorDevices(includeShutdown: true)
      : <Map<String, Object?>>[];
  return {
    'available': emulator != null || iosAvailable,
    'reason': emulator == null && !iosAvailable
        ? '未找到 Android Emulator 或 Xcode Simulator'
        : null,
    'path': emulator,
    'avds': avds,
    'android': {'available': emulator != null, 'path': emulator, 'avds': avds},
    'ios': {
      'available': iosAvailable,
      'path': iosAvailable ? '/usr/bin/xcrun' : null,
      'devices': iosDevices,
    },
  };
}

Future<Map<String, Object?>> _startEmulator(Map<String, dynamic> body) async {
  if (body['platform'] == 'ios') {
    final serial = body['serial'] as String?;
    if (serial == null) throw ArgumentError('请选择 iOS Simulator');
    final udid = _iosUdid(serial);
    final known = await _iosSimulatorDevices(includeShutdown: true);
    if (!known.any((item) => item['nativeId'] == udid)) {
      throw ArgumentError('iOS Simulator 不存在或不可用');
    }
    final boot = await _run('/usr/bin/xcrun', ['simctl', 'boot', udid]);
    if (boot.exitCode != 0 &&
        !boot.stderr.toString().contains('current state: Booted')) {
      return {
        'started': false,
        'pid': null,
        'command': 'xcrun simctl boot $udid',
        'stdout': boot.stdout,
        'stderr': boot.stderr,
      };
    }
    final status = await _run('/usr/bin/xcrun', [
      'simctl',
      'bootstatus',
      udid,
      '-b',
    ], timeout: const Duration(minutes: 2));
    return {
      'started': status.exitCode == 0,
      'pid': null,
      'command': 'xcrun simctl boot $udid',
      'stdout': status.stdout,
      'stderr': status.stderr,
    };
  }
  final avd = body['avd'] as String?;
  final coldBoot = body['coldBoot'] == true;
  if (avd == null || !RegExp(r'^[A-Za-z0-9_. -]+$').hasMatch(avd))
    throw ArgumentError('AVD 名称无效');
  final emulator = await _findEmulator();
  if (emulator == null) throw StateError('未找到 Android Emulator');
  final listed = await _run(emulator, const ['-list-avds']);
  final avds = (listed.stdout as String)
      .split('\n')
      .map((item) => item.trim())
      .where((item) => item.isNotEmpty)
      .toList();
  if (!avds.contains(avd)) throw ArgumentError('AVD 不存在或不可用');
  final args = ['-avd', avd, if (coldBoot) '-no-snapshot-load'];
  final process = await Process.start(
    emulator,
    args,
    mode: ProcessStartMode.detached,
  );
  return {
    'started': true,
    'pid': process.pid,
    'command': [emulator, ...args].join(' '),
  };
}

Future<Map<String, Object>> _stopEmulator(Map<String, dynamic> body) async {
  final serial = body['serial'] as String?;
  if (serial != null && _isIosSimulator(serial)) {
    final result = await _run('/usr/bin/xcrun', [
      'simctl',
      'shutdown',
      _iosUdid(serial),
    ]);
    return {
      'stopped': result.exitCode == 0,
      'stdout': result.stdout,
      'stderr': result.stderr,
    };
  }
  if (serial == null || !serial.startsWith('emulator-'))
    throw ArgumentError('请选择 Android 模拟器');
  final adb = await _requireAdb();
  final result = await _run(adb, ['-s', serial, 'emu', 'kill']);
  return {
    'stopped': result.exitCode == 0,
    'stdout': result.stdout,
    'stderr': result.stderr,
  };
}

Future<Map<String, Object?>> _clipboard(String serial) async {
  if (_isIosSimulator(serial)) {
    final result = await _run('/usr/bin/xcrun', [
      'simctl',
      'pbpaste',
      _iosUdid(serial),
    ]);
    return {
      'success': result.exitCode == 0,
      'supported': true,
      'text': (result.stdout as String).trimRight(),
      'stderr': result.stderr,
      'note': 'iOS Simulator 剪贴板',
    };
  }
  _validateSerial(serial);
  final result = await _run(await _requireAdb(), [
    '-s',
    serial,
    'shell',
    'cmd',
    'clipboard',
    'get',
  ]);
  final combined = '${result.stdout}\n${result.stderr}';
  final supported =
      result.exitCode == 0 &&
      !combined.contains('No shell command implementation');
  return {
    'success': supported,
    'supported': supported,
    'text': (result.stdout as String).trimRight(),
    'stderr': supported
        ? result.stderr
        : '当前 ROM 未提供可供 ADB Shell 使用的 Clipboard 命令。Android/Samsung 真机常见此限制；模拟器或安装专用剪贴板辅助应用后才可读写。',
    'note': 'Android 10 及以上真机可能因厂商策略限制读取；模拟器通常可用。',
  };
}

Future<Map<String, Object?>> _setClipboard(
  Map<String, dynamic> body,
  String serial,
) async {
  if (_isIosSimulator(serial)) {
    final text = body['text'] as String?;
    if (text == null || text.length > 100000) throw ArgumentError('剪贴板文本无效或过长');
    final process = await Process.start('/usr/bin/xcrun', [
      'simctl',
      'pbcopy',
      _iosUdid(serial),
    ], runInShell: false);
    unawaited(process.stdout.drain<void>());
    final stderrFuture = process.stderr
        .transform(const Utf8Decoder(allowMalformed: true))
        .join();
    try {
      process.stdin.write(text);
      await process.stdin.close();
    } catch (_) {
      // Child exited before consuming stdin; exit code and stderr report the failure.
    }
    final exitCode = await process.exitCode.timeout(
      const Duration(seconds: 10),
      onTimeout: () {
        process.kill(ProcessSignal.sigkill);
        return 124;
      },
    );
    final stderrText = await stderrFuture.timeout(
      const Duration(milliseconds: 250),
      onTimeout: () => '写入剪贴板超时',
    );
    return {
      'success': exitCode == 0,
      'supported': true,
      'stderr': stderrText,
      'note': 'iOS Simulator 剪贴板',
    };
  }
  _validateSerial(serial);
  final text = body['text'] as String?;
  if (text == null || text.length > 100000) throw ArgumentError('剪贴板文本无效或过长');
  final result = await _run(await _requireAdb(), [
    '-s',
    serial,
    'shell',
    'cmd',
    'clipboard',
    'set',
    _shellQuote(text),
  ]);
  final combined = '${result.stdout}\n${result.stderr}';
  final supported =
      result.exitCode == 0 &&
      !combined.contains('No shell command implementation');
  return {
    'success': supported,
    'supported': supported,
    'stderr': supported
        ? result.stderr
        : '当前 ROM 未提供可供 ADB Shell 使用的 Clipboard 命令，无法可靠读写剪贴板。',
    'note': '部分真机 ROM 会限制 ADB Shell 写入剪贴板；模拟器通常可用。',
  };
}

Future<bool> _isEmulator(String serial) async {
  if (_isIosSimulator(serial)) return true;
  if (serial.startsWith('emulator-')) return true;
  final result = await _run(await _requireAdb(), [
    '-s',
    serial,
    'shell',
    'getprop',
    'ro.kernel.qemu',
  ]);
  return (result.stdout as String).trim() == '1';
}

Future<Map<String, Object?>> _deviceTime(String serial) async {
  _validateSerial(serial);
  if (_isIosSimulator(serial)) {
    throw UnsupportedError('设备时间查看与修改当前仅支持 Android');
  }
  final adb = await _requireAdb();
  final results = await Future.wait([
    _run(adb, ['-s', serial, 'shell', 'date', '+%Y-%m-%d %H:%M:%S %Z']),
    _run(adb, ['-s', serial, 'shell', 'getprop', 'persist.sys.timezone']),
    _run(adb, [
      '-s',
      serial,
      'shell',
      'settings',
      'get',
      'global',
      'auto_time',
    ]),
    _run(adb, [
      '-s',
      serial,
      'shell',
      'settings',
      'get',
      'global',
      'auto_time_zone',
    ]),
  ]);
  return {
    'current': (results[0].stdout as String).trim(),
    'timezone': (results[1].stdout as String).trim(),
    'autoTime': (results[2].stdout as String).trim() == '1',
    'autoTimezone': (results[3].stdout as String).trim() == '1',
    'isEmulator': await _isEmulator(serial),
  };
}

Future<Map<String, Object?>> _setDeviceTime(
  Map<String, dynamic> body,
  String serial,
) async {
  _validateSerial(serial);
  if (_isIosSimulator(serial)) {
    throw UnsupportedError('设备时间修改当前仅支持 Android 模拟器');
  }
  if (!await _isEmulator(serial))
    throw ArgumentError('为避免影响真实设备，设备时间修改仅支持模拟器；真机可只读查看。');
  final action = body['action'] as String?;
  final adb = await _requireAdb();
  List<String> args;
  if (action == 'auto') {
    final enabled = body['enabled'] == true ? '1' : '0';
    args = [
      '-s',
      serial,
      'shell',
      'settings',
      'put',
      'global',
      'auto_time',
      enabled,
    ];
  } else if (action == 'timezone') {
    final zone = body['timezone'] as String?;
    if (zone == null || !RegExp(r'^[A-Za-z0-9_+\-/]{1,80}$').hasMatch(zone))
      throw ArgumentError('时区格式无效，例如 Asia/Shanghai');
    args = ['-s', serial, 'shell', 'setprop', 'persist.sys.timezone', zone];
  } else if (action == 'manual') {
    final value = body['value'] as String?;
    if (value == null || !RegExp(r'^\d{8}\.\d{6}$').hasMatch(value))
      throw ArgumentError('时间格式无效');
    args = ['-s', serial, 'shell', 'date', '-s', value];
  } else {
    throw ArgumentError('不支持的时间操作');
  }
  final result = await _run(adb, args);
  return {
    'success': result.exitCode == 0,
    'stderr': result.stderr,
    'stdout': result.stdout,
  };
}

