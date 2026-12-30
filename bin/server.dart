import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'scrcpy.dart';
import 'scrcpy_installer.dart';
import 'android_artifacts.dart';
import 'play_review.dart';
import 'certificate_viewer.dart';
import 'incident_report.dart';
import 'wireless_adb.dart';
import 'test_workflow.dart';
import 'app_permissions.dart';
import 'process_runner.dart';
import 'uploads.dart';
import 'ios_install.dart';
import 'local_presets.dart';
import 'automation_scripts.dart';
import 'crash_retrace.dart';
import 'sqlite_inspector.dart';
import 'ipa_inspector.dart';
import 'runtime_paths.dart';

part 'server_devices.dart';
part 'server_media.dart';
part 'server_http.dart';
part 'server_apps.dart';
part 'server_logs.dart';
part 'server_files.dart';
part 'server_tools.dart';

final _runtimePaths = RuntimePaths.current;
final _testWorkflow = TestWorkflow(_requireAdb);
final _appPermissions = AppPermissions(_requireAdb, busy: _testWorkflow.resetting);

final _wirelessAdb = WirelessAdb(_requireAdb);

final _androidArtifacts = AndroidArtifacts(_requireAdb);
final _incidentBusy = <String>{};

final _scrcpyInstaller = ScrcpyInstaller(
  health: _scrcpy.health,
  hostArch: _runtimePaths.hostArch,
  installDirPath: _runtimePaths.managedScrcpyDir.path,
  installOfficial: Platform.isMacOS
      ? (log) => installOfficialScrcpyRelease(
            installDir: _runtimePaths.managedScrcpyDir,
            arch: _runtimePaths.hostArch,
            log: log,
          )
      : null,
  findBrew: () async {
    if (!Platform.isMacOS) return null;
    for (final path in ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) {
      if (File(path).existsSync()) return path;
    }
    return _which('brew');
  },
);

final _scrcpy = ScrcpyManager(findExecutable: () async {
  final override = Platform.environment['DEVICE_CENTER_SCRCPY']?.trim();
  if (override != null && override.isNotEmpty && File(override).existsSync()) {
    return override;
  }
  final managedOrBundled = _runtimePaths.findBundledExecutable('scrcpy');
  if (managedOrBundled != null) return managedOrBundled;
  final fromPath = await _which('scrcpy');
  if (fromPath != null) return fromPath;
  for (final path in ['/opt/homebrew/bin/scrcpy', '/usr/local/bin/scrcpy']) {
    if (File(path).existsSync()) return path;
  }
  return null;
}, findAdb: _requireAdb);

const _port = 17321;
final _publicDirectory = Directory(_runtimePaths.publicDir);
final _localPresets = LocalPresets(_runtimePaths.localPresetsFile);
final _automationScripts =
    AutomationScriptsStore(_runtimePaths.automationScriptsFile);

final _recordings = <String, _ScreenRecording>{};
final _recordingFiles = <String, _ScreenRecording>{};
const _iosSimulatorPrefix = 'ios-simulator:';
const _iosDevicePrefix = 'ios-device:';

class CommandDefinition {
  const CommandDefinition({
    required this.id,
    required this.title,
    required this.category,
    required this.description,
    required this.parameters,
    required this.fallbacks,
    required this.arguments,
  });

  final String id;
  final String title;
  final String category;
  final String description;
  final List<Map<String, String>> parameters;
  final List<String> fallbacks;
  final List<String> Function(String serial) arguments;

  Map<String, Object> toJson(String serial) => {
    'id': id,
    'title': title,
    'category': category,
    'description': description,
    'risk': 'readOnly',
    'timeoutMs': 6000,
    'parameters': parameters,
    'fallbacks': fallbacks,
    'displayCommand': ['adb', '-s', serial, ...arguments(serial)].join(' '),
  };
}

final _catalog = <CommandDefinition>[
  CommandDefinition(
    id: 'architecture',
    title: '系统架构与 ABI',
    category: '核心硬件',
    description: '读取系统支持的 32/64 位应用 ABI 与内核架构，并将多个证据合并为系统位数结论。',
    parameters: const [
      {'token': '-s <serial>', 'meaning': '指定当前目标设备', 'rule': '只能使用已发现的设备序列号'},
      {
        'token': 'getprop',
        'meaning': '读取 Android 系统属性',
        'rule': '标准 Android Shell 命令',
      },
      {
        'token': 'ro.product.cpu.abilist64',
        'meaning': '64 位应用 ABI 列表',
        'rule': '需要结合 32 位 ABI 与 uname 判断',
      },
    ],
    fallbacks: const [
      'ro.product.cpu.abilist',
      'ro.product.cpu.abilist32',
      'uname -m',
    ],
    arguments: (serial) => const ['shell', 'getprop'],
  ),
  CommandDefinition(
    id: 'cpu',
    title: 'CPU 与 SoC',
    category: '核心硬件',
    description: '读取内核 CPU 信息；不同品牌可能隐藏核心型号，因此同时建议读取 SoC 属性和 CPU sysfs。',
    parameters: const [
      {
        'token': 'shell',
        'meaning': '在设备 Shell 中执行',
        'rule': '以 adb shell 用户权限读取',
      },
      {'token': 'cat', 'meaning': '输出原始文件内容', 'rule': '由本地服务解析，不依赖 grep/awk'},
      {
        'token': '/proc/cpuinfo',
        'meaning': 'Linux CPU 信息接口',
        'rule': 'ROM 可能裁剪部分字段',
      },
    ],
    fallbacks: const [
      'ro.soc.model',
      'ro.soc.manufacturer',
      'ro.board.platform',
    ],
    arguments: (serial) => const ['shell', 'cat', '/proc/cpuinfo'],
  ),
  CommandDefinition(
    id: 'memory',
    title: '物理内存',
    category: '系统资源',
    description: '读取真实可寻址内存、可用内存与交换空间。商品标称容量只作为推测值展示。',
    parameters: const [
      {'token': '/proc/meminfo', 'meaning': '内核内存统计', 'rule': '数值通常以 kB 表示'},
      {'token': 'MemTotal', 'meaning': '系统可见物理内存', 'rule': '通常小于商品标称内存'},
      {
        'token': 'MemAvailable',
        'meaning': '内核估算可用内存',
        'rule': '比 MemFree 更接近实际可分配空间',
      },
    ],
    fallbacks: const ['dumpsys meminfo', 'ro.config.low_ram'],
    arguments: (serial) => const ['shell', 'cat', '/proc/meminfo'],
  ),
  CommandDefinition(
    id: 'display',
    title: '显示能力',
    category: '显示与电池',
    description: '读取物理和逻辑分辨率；用户或系统可能覆盖逻辑尺寸，因此两种结果分开展示。',
    parameters: const [
      {
        'token': 'wm',
        'meaning': 'Android Window Manager 命令',
        'rule': '旧 ROM 的输出格式可能不同',
      },
      {
        'token': 'size',
        'meaning': '读取显示尺寸',
        'rule': '可能同时返回 Physical 与 Override size',
      },
    ],
    fallbacks: const ['dumpsys display', 'dumpsys window displays'],
    arguments: (serial) => const [
      'shell',
      'sh',
      '-c',
      'wm size; wm density; dumpsys display 2>/dev/null',
    ],
  ),
  CommandDefinition(
    id: 'battery',
    title: '电池状态',
    category: '显示与电池',
    description: '读取电量、电压、温度和充电来源。温度通常以 0.1 摄氏度为单位。',
    parameters: const [
      {
        'token': 'dumpsys',
        'meaning': '查询 Android 系统服务',
        'rule': '输出结构可能因 Android 版本变化',
      },
      {'token': 'battery', 'meaning': '电池服务', 'rule': '普通 adb shell 通常可访问'},
      {'token': 'temperature', 'meaning': '电池温度原始值', 'rule': '通常需要除以 10 转为摄氏度'},
    ],
    fallbacks: const ['power_supply battery', 'dumpsys thermalservice'],
    arguments: (serial) => const ['shell', 'dumpsys', 'battery'],
  ),
  CommandDefinition(
    id: 'thermal',
    title: '温度与热状态',
    category: '显示与电池',
    description:
        '读取 Android ThermalService 提供的 CPU、GPU、电池和机身温度，以及当前热状态。不同设备可公开的传感器类型不同。',
    parameters: const [
      {
        'token': 'dumpsys',
        'meaning': '查询 Android 系统服务',
        'rule': '输出结构随 Android 版本和 ROM 变化',
      },
      {
        'token': 'thermalservice',
        'meaning': 'Android 热管理服务',
        'rule': '优先读取 HAL 当前传感器数据',
      },
      {
        'token': 'mType',
        'meaning': '标准温度传感器类型',
        'rule': '1=CPU，2=电池，5=GPU，其他类型保留显示',
      },
      {'token': 'mStatus', 'meaning': '热状态等级', 'rule': '0 表示无热限制，数值越高表示限制越严重'},
    ],
    fallbacks: const [
      'Thermal HAL current temperatures',
      '/sys/class/thermal（设备允许时）',
      'Battery Service temperature',
    ],
    arguments: (serial) => const ['shell', 'dumpsys', 'thermalservice'],
  ),
  CommandDefinition(
    id: 'kernel',
    title: '内核与运行状态',
    category: '系统内核',
    description:
        '读取 Linux 内核版本、内核架构、页大小、CPU 调度器、运行时间和负载平均值。部分内核会限制 governor 读取。',
    parameters: const [
      {'token': 'uname -a', 'meaning': '内核版本与架构', 'rule': '标准 Linux 内核信息'},
      {'token': 'getconf PAGESIZE', 'meaning': '内存页大小', 'rule': '单位为字节'},
      {'token': '/proc/uptime', 'meaning': '系统运行时间', 'rule': '第一个数值为秒'},
      {'token': '/proc/loadavg', 'meaning': '负载平均值', 'rule': '分别为 1、5、15 分钟'},
    ],
    fallbacks: const [
      'getprop ro.kernel.version',
      '/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor',
    ],
    arguments: (serial) => const [
      'shell',
      'sh',
      '-c',
      'uname -a; getconf PAGESIZE; cat /proc/uptime; cat /proc/loadavg; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || true',
    ],
  ),
  CommandDefinition(
    id: 'identity',
    title: '设备身份与系统版本',
    category: '系统身份',
    description:
        '读取品牌、制造商、型号、设备代号、产品名、Build 指纹、Android 版本、API Level、安全补丁和基带版本。',
    parameters: const [
      {'token': 'getprop', 'meaning': '系统属性表', 'rule': '仅读取公开 Android 属性'},
      {
        'token': 'ro.build.fingerprint',
        'meaning': 'Build 指纹',
        'rule': '用于精确定位 ROM 构建',
      },
      {
        'token': 'ro.build.version.sdk',
        'meaning': 'API Level',
        'rule': 'Android 平台 API 级别',
      },
    ],
    fallbacks: const [
      'ro.product.*',
      'gsm.version.baseband',
      'ro.build.version.security_patch',
    ],
    arguments: (serial) => const ['shell', 'getprop'],
  ),
  CommandDefinition(
    id: 'storage',
    title: '存储与加密状态',
    category: '系统资源',
    description: '读取分区容量、已用与可用空间、文件系统类型，以及 Android 文件加密状态。不同 ROM 可能隐藏部分挂载点。',
    parameters: const [
      {'token': 'df -h', 'meaning': '分区容量统计', 'rule': '显示总量、已用、可用与挂载点'},
      {'token': 'df -T', 'meaning': '文件系统类型', 'rule': '部分 ROM 会省略类型'},
      {'token': 'ro.crypto.*', 'meaning': '存储加密属性', 'rule': '仅作为系统加密线索'},
    ],
    fallbacks: const ['dumpsys diskstats', 'vdc cryptfs cryptocomplete'],
    arguments: (serial) => const [
      'shell',
      'sh',
      '-c',
      'df -h; echo ---FILESYSTEM---; df -T; echo ---CRYPTO---; getprop ro.crypto.state; getprop ro.crypto.type',
    ],
  ),
];

Future<void> main() async {
  final requestedPort =
      int.tryParse(Platform.environment['DEVICE_CENTER_PORT'] ?? '') ?? _port;
  final server = await HttpServer.bind(
    InternetAddress.loopbackIPv4,
    requestedPort,
  );
  var shuttingDown = false;
  Future<void> shutdown(ProcessSignal signal) async {
    if (shuttingDown) return;
    shuttingDown = true;
    final installerTask = _scrcpyInstaller.task;
    if (installerTask != null) {
      _scrcpyInstaller.cancel();
      await installerTask.timeout(
        const Duration(seconds: 5),
        onTimeout: () {},
      );
    }
    await _closeRecordings();
    await _testWorkflow.close();
    await _androidArtifacts.close();
    await _scrcpy.close();
    await server.close(force: true);
    exit(0);
  }
  ProcessSignal.sigint.watch().listen(shutdown);
  if (!Platform.isWindows) {
    ProcessSignal.sigterm.watch().listen(shutdown);
  }
  stdout.writeln('Device Center: http://127.0.0.1:${server.port}');
  await for (final request in server) {
    unawaited(_handle(request));
  }
}

Future<Map<String, Object>> _executeCommand(Map<String, dynamic> body) async {
  final id = body['id'] as String?;
  final serial = body['serial'] as String?;
  final definition = _catalog.where((item) => item.id == id).firstOrNull;
  if (definition == null) throw ArgumentError('不允许执行该命令');
  final commandId = id!;
  if (serial == null) {
    throw ArgumentError('设备序列号无效');
  }
  _validateSerial(serial);
  if (_isIosSimulator(serial)) {
    throw UnsupportedError('Android 硬件检测命令不适用于 iOS Simulator');
  }
  final adb = await _requireAdb();
  final startedAt = DateTime.now();
  final result = await _run(adb, [
    '-s',
    serial,
    ...definition.arguments(serial),
  ]);
  return {
    'id': commandId,
    'command': ['adb', '-s', serial, ...definition.arguments(serial)].join(' '),
    'stdout': result.stdout,
    'stderr': result.stderr,
    'exitCode': result.exitCode,
    'durationMs': DateTime.now().difference(startedAt).inMilliseconds,
  };
}

void _validateSerial(String serial) {
  if (_isIosPhysicalDevice(serial)) {
    throw UnsupportedError('iOS 真机第一阶段仅支持设备识别与基本信息展示');
  }
  if (!RegExp(r'^[A-Za-z0-9._:-]+$').hasMatch(serial)) {
    throw ArgumentError('设备序列号无效');
  }
}

void _validatePackageName(String packageName) {
  if (!RegExp(
    r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$',
  ).hasMatch(packageName)) {
    throw ArgumentError('应用包名无效');
  }
}

List<int> _pngPayload(List<int> bytes) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (var index = 0; index <= bytes.length - signature.length; index++) {
    var matches = true;
    for (var offset = 0; offset < signature.length; offset++) {
      if (bytes[index + offset] != signature[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return bytes.sublist(index);
  }
  return bytes;
}

final _executableCache = <String, String>{};

List<String> _androidSdkRoots() {
  final home = Platform.environment['HOME'];
  return <String?>[
    Platform.environment['ANDROID_SDK_ROOT'],
    Platform.environment['ANDROID_HOME'],
    if (home != null)
      '$home${Platform.pathSeparator}Library${Platform.pathSeparator}Android${Platform.pathSeparator}sdk',
    if (home != null)
      '$home${Platform.pathSeparator}Android${Platform.pathSeparator}Sdk',
  ].whereType<String>().where((root) => root.isNotEmpty).toList();
}

Future<String> _requireAdb() async {
  final adb = await _findExecutable('adb');
  if (adb == null)
    throw StateError('未找到 adb。请安装 Android Platform Tools 或配置 PATH。');
  return adb;
}

Future<String?> _findExecutable(String name) async {
  if (name == 'adb') {
    final override = Platform.environment['DEVICE_CENTER_ADB']?.trim();
    if (override != null && override.isNotEmpty && File(override).existsSync()) {
      return override;
    }
  }
  final cached = _executableCache[name];
  if (cached != null && File(cached).existsSync()) return cached;
  final fromPath = await _which(name);
  if (fromPath != null && fromPath.isNotEmpty) {
    _executableCache[name] = fromPath;
    return fromPath;
  }
  final fromStandard = findStandardExecutable(name);
  if (fromStandard != null) {
    _executableCache[name] = fromStandard;
    return fromStandard;
  }
  for (final root in _androidSdkRoots()) {
    final path =
        '$root${Platform.pathSeparator}platform-tools${Platform.pathSeparator}$name';
    if (File(path).existsSync()) {
      _executableCache[name] = path;
      return path;
    }
  }
  final fromBundle = _runtimePaths.findBundledExecutable(name);
  if (fromBundle != null) {
    _executableCache[name] = fromBundle;
    return fromBundle;
  }
  return null;
}

Future<bool> _simctlAvailable() async {
  if (!Platform.isMacOS || !File('/usr/bin/xcrun').existsSync()) return false;
  try {
    final result = await _run('/usr/bin/xcrun', const ['--find', 'simctl']);
    return result.exitCode == 0 && (result.stdout as String).trim().isNotEmpty;
  } catch (_) {
    return false;
  }
}

Future<bool> _devicectlAvailable() async {
  if (!Platform.isMacOS || !File('/usr/bin/xcrun').existsSync()) return false;
  try {
    final result = await _run('/usr/bin/xcrun', const ['--find', 'devicectl']);
    return result.exitCode == 0 && (result.stdout as String).trim().isNotEmpty;
  } catch (_) {
    return false;
  }
}

Future<String> _simctlExecutable() async {
  final result = await _run('/usr/bin/xcrun', const ['--find', 'simctl']);
  final path = (result.stdout as String).trim();
  if (result.exitCode != 0 || path.isEmpty || !File(path).existsSync()) {
    throw StateError('未找到 Xcode simctl');
  }
  return path;
}

Future<Object?> _plistToJson(String plist) async {
  final process = await Process.start('/usr/bin/plutil', const [
    '-convert',
    'json',
    '-o',
    '-',
    '-',
  ], runInShell: false);
  final stdoutFuture = process.stdout.transform(utf8.decoder).join();
  final stderrFuture = process.stderr.transform(utf8.decoder).join();
  process.stdin.write(plist);
  await process.stdin.close();
  final exitCode = await process.exitCode;
  final output = await stdoutFuture;
  final error = await stderrFuture;
  if (exitCode != 0) throw FormatException('无法解析 simctl plist：$error');
  return jsonDecode(output);
}

Future<String?> _findEmulator() async {
  final cached = _executableCache['emulator'];
  if (cached != null && File(cached).existsSync()) return cached;
  final fromPath = await _which('emulator');
  if (fromPath != null && fromPath.isNotEmpty) {
    _executableCache['emulator'] = fromPath;
    return fromPath;
  }
  for (final root in _androidSdkRoots()) {
    final candidate =
        '$root${Platform.pathSeparator}emulator${Platform.pathSeparator}emulator';
    if (File(candidate).existsSync()) {
      _executableCache['emulator'] = candidate;
      return candidate;
    }
  }
  return null;
}

Future<String?> _which(String executable) async {
  try {
    final result = await _run('which', [executable]);
    if (result.exitCode != 0) return null;
    final lines = (result.stdout as String)
        .split('\n')
        .map((line) => line.trim())
        .where((line) => line.isNotEmpty);
    return lines.firstOrNull;
  } catch (_) {
    return null;
  }
}

Future<ProcessResult> _run(
  String executable,
  List<String> arguments, {
  Duration timeout = const Duration(seconds: 10),
}) => runProcess(executable, arguments, timeout: timeout);

extension<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
