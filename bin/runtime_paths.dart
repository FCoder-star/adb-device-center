import 'dart:io';
import 'process_runner.dart';

/// Resolves read-only resources, writable user data, and bundled tool locations
/// across both `dart run` development mode and a compiled macOS `.app` bundle.
class RuntimePaths {
  const RuntimePaths({
    required this.isAppBundle,
    required this.publicDir,
    required this.dataDir,
    required this.toolsDir,
    required this.bundledBinDirs,
    required this.hostArch,
  });

  final bool isAppBundle;
  final String publicDir;
  final String dataDir;
  final String toolsDir;
  final List<String> bundledBinDirs;
  final String hostArch;

  File get localPresetsFile =>
      File('$dataDir${Platform.pathSeparator}local${Platform.pathSeparator}quick-text.json');

  File get automationScriptsFile => File(
      '$dataDir${Platform.pathSeparator}local${Platform.pathSeparator}automation-scripts.json');

  Directory get managedScrcpyDir =>
      Directory('$dataDir${Platform.pathSeparator}tools${Platform.pathSeparator}scrcpy');

  static final RuntimePaths current = RuntimePaths.resolve();

  static String detectHostArch({String? platformVersion}) {
    final version = (platformVersion ?? Platform.version).toLowerCase();
    if (version.contains('arm64') || version.contains('aarch64')) {
      return 'arm64';
    }
    if (version.contains('x64') ||
        version.contains('x86_64') ||
        version.contains('amd64')) {
      return 'x86_64';
    }
    return 'x86_64';
  }

  static RuntimePaths resolve({
    Map<String, String>? environment,
    String? scriptPath,
    String? executablePath,
    bool? isMacOS,
    String? platformVersion,
  }) {
    final env = environment ?? Platform.environment;
    final mac = isMacOS ?? Platform.isMacOS;
    final arch = detectHostArch(platformVersion: platformVersion);
    final rawScript = scriptPath ?? _safeScriptPath();
    final rawExecutable = executablePath ?? Platform.resolvedExecutable;
    final isSourceScript = rawScript != null && rawScript.endsWith('.dart');

    final execFile = File(rawExecutable);
    final execDir = execFile.parent.path;
    final contentsDir = execFile.parent.parent.path;
    final resourcesCandidate = '$contentsDir/Resources';
    final inMacBundle =
        !isSourceScript &&
        (execDir.endsWith('/Contents/MacOS') ||
            (mac &&
                execDir.endsWith('/MacOS') &&
                Directory(resourcesCandidate).existsSync()));

    final home = env['HOME'];
    late final String defaultPublicDir;
    late final String defaultDataDir;
    late final String defaultToolsDir;

    if (inMacBundle) {
      defaultPublicDir = '$resourcesCandidate/public';
      defaultDataDir = home != null && home.isNotEmpty
          ? '$home/Library/Application Support/Device Center'
          : '${Directory.systemTemp.path}/device-center';
      defaultToolsDir = '$resourcesCandidate/tools';
    } else {
      final anchor = isSourceScript ? rawScript : rawExecutable;
      final repoRoot = File(anchor).parent.parent.path;
      defaultPublicDir = '$repoRoot${Platform.pathSeparator}public';
      defaultDataDir = '$repoRoot${Platform.pathSeparator}.device-center';
      defaultToolsDir =
          '$repoRoot${Platform.pathSeparator}.device-center${Platform.pathSeparator}tools';
    }

    final publicDir = _nonEmptyEnv(env, 'DEVICE_CENTER_PUBLIC_DIR') ??
        defaultPublicDir;
    final dataDir = _nonEmptyEnv(env, 'DEVICE_CENTER_DATA_DIR') ??
        defaultDataDir;
    final toolsDir = _nonEmptyEnv(env, 'DEVICE_CENTER_TOOLS_DIR') ??
        defaultToolsDir;

    final extraFromEnv = (_nonEmptyEnv(env, 'DEVICE_CENTER_BUNDLED_BIN_DIRS') ?? '')
        .split(':')
        .map((entry) => entry.trim())
        .where((entry) => entry.isNotEmpty);

    final candidates = <String>[
      ...extraFromEnv,
      '$dataDir/tools/scrcpy',
      '$dataDir/tools/platform-tools',
      '$dataDir/tools/bin',
      '$toolsDir/scrcpy-$arch',
      '$toolsDir/scrcpy',
      '$toolsDir/platform-tools-$arch',
      '$toolsDir/platform-tools',
      '$toolsDir/bin',
    ];
    final seen = <String>{};
    final bundledBinDirs = <String>[];
    for (final dir in candidates) {
      if (seen.add(dir)) bundledBinDirs.add(dir);
    }

    return RuntimePaths(
      isAppBundle: inMacBundle,
      publicDir: publicDir,
      dataDir: dataDir,
      toolsDir: toolsDir,
      bundledBinDirs: bundledBinDirs,
      hostArch: arch,
    );
  }

  String? findBundletoolJar({Map<String, String>? environment}) {
    final env = environment ?? Platform.environment;
    final explicit = _nonEmptyEnv(env, 'BUNDLETOOL_JAR');
    if (explicit != null) {
      return File(explicit).existsSync() ? explicit : null;
    }
    for (final candidate in [
      '$toolsDir${Platform.pathSeparator}bundletool.jar',
      '$dataDir${Platform.pathSeparator}tools${Platform.pathSeparator}bundletool.jar',
    ]) {
      if (File(candidate).existsSync()) return candidate;
    }
    return null;
  }

  String? findBundledExecutable(String name, {List<String> preferredDirs = const []}) {
    for (final dir in [...preferredDirs, ...bundledBinDirs]) {
      final candidate = '$dir${Platform.pathSeparator}$name';
      if (File(candidate).existsSync()) return candidate;
    }
    return null;
  }

  static String? _safeScriptPath() {
    try {
      return Platform.script.scheme == 'file'
          ? Platform.script.toFilePath()
          : null;
    } catch (_) {
      return null;
    }
  }

  static String? _nonEmptyEnv(Map<String, String> env, String key) {
    final value = env[key]?.trim();
    return value == null || value.isEmpty ? null : value;
  }
}

const macStandardBinDirs = <String>[
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
];

String? findStandardExecutable(String name, {bool? isMacOS}) {
  final dirs = (isMacOS ?? Platform.isMacOS)
      ? macStandardBinDirs
      : const ['/usr/local/bin', '/usr/bin', '/bin'];
  for (final dir in dirs) {
    final candidate = '$dir${Platform.pathSeparator}$name';
    if (File(candidate).existsSync()) return candidate;
  }
  return null;
}

/// Formats low-level process launch errors (wrong CPU arch, missing binary,
/// broken dylib, permission denied) into actionable Chinese diagnostics.
String formatProcessError(Object error, {String? toolName}) {
  final label = toolName == null || toolName.isEmpty ? '外部工具' : toolName;
  final raw = error.toString();
  final lower = raw.toLowerCase();
  if (lower.contains('bad cpu type') || lower.contains('exec format error')) {
    return '$label 与当前 Mac CPU 架构不兼容（请确认使用了对应 Intel / Apple Silicon 版本，或重新安装官方版本）。';
  }
  if (lower.contains('dyld:') ||
      lower.contains('library not loaded') ||
      lower.contains('symbol not found')) {
    return '$label 依赖的系统动态库缺失或版本不兼容（常见于旧版 Homebrew 安装），建议改用内置或官方独立版本。';
  }
  if (lower.contains('permission denied') || lower.contains('operation not permitted')) {
    return '$label 缺少执行权限或被 macOS 系统安全策略拦截（请检查文件权限或在「隐私与安全性」中放行）。';
  }
  if (lower.contains('no such file or directory')) {
    return '未找到可执行文件 $label，请确认工具已安装且路径有效。';
  }
  return '$label 执行失败：$raw';
}

String? formatJavaToolError(String tool, String output) {
  final lower = output.toLowerCase();
  if (lower.contains('unable to locate a java runtime') ||
      lower.contains('no java runtime present')) {
    return '$tool 需要有效的 Java 运行环境（当前仅检测到 macOS 占位程序 /usr/bin/java），请安装 JDK 17+ 或 Android Studio。';
  }
  if (lower.contains('unsupportedclassversionerror') ||
      lower.contains('has been compiled by a more recent version of the java runtime')) {
    return '$tool 所需的 Java 版本高于当前系统 JDK，请升级到 JDK 17+ 或配置 Android Studio 内置 JBR。';
  }
  return null;
}

Future<bool> _defaultHasMacJavaRuntime() async {
  if (!Platform.isMacOS || !File('/usr/libexec/java_home').existsSync()) {
    return false;
  }
  try {
    final result = await runProcess(
      '/usr/libexec/java_home',
      const [],
      timeout: const Duration(seconds: 4),
    );
    return result.exitCode == 0 &&
        result.stdout.toString().trim().isNotEmpty;
  } catch (_) {
    return false;
  }
}

/// Finds a usable Java binary while avoiding macOS's `/usr/bin/java` stub popup
/// when no JVM is actually installed.
Future<String?> findJavaExecutable({
  Map<String, String>? environment,
  bool? isMacOS,
  List<String>? directCandidates,
  List<String>? jvmRoots,
  List<String>? optRoots,
  Future<bool> Function()? hasMacJavaRuntime,
  Future<String?> Function(String)? which,
}) async {
  final env = environment ?? Platform.environment;
  final mac = isMacOS ?? Platform.isMacOS;
  final home = env['HOME'];

  final candidates = directCandidates ??
      <String>[
        if (env['JAVA_HOME'] != null && env['JAVA_HOME']!.trim().isNotEmpty)
          '${env['JAVA_HOME']!.trim()}/bin/java',
        if (mac) ...[
          '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java',
          '/Applications/Android Studio.app/Contents/jre/Contents/Home/bin/java',
          if (home != null && home.isNotEmpty)
            '$home/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java',
          '/opt/homebrew/opt/openjdk/bin/java',
          '/usr/local/opt/openjdk/bin/java',
        ],
      ];
  for (final candidate in candidates) {
    if (File(candidate).existsSync()) return candidate;
  }

  final roots = jvmRoots ??
      (mac
          ? [
              '/Library/Java/JavaVirtualMachines',
              if (home != null && home.isNotEmpty)
                '$home/Library/Java/JavaVirtualMachines',
            ]
          : const <String>[]);
  for (final rootPath in roots) {
    final root = Directory(rootPath);
    if (!root.existsSync()) continue;
    final entries = root.listSync().whereType<Directory>().toList()
      ..sort((a, b) => b.path.compareTo(a.path));
    for (final entry in entries) {
      final candidate = '${entry.path}/Contents/Home/bin/java';
      if (File(candidate).existsSync()) return candidate;
    }
  }

  final homebrewOptRoots =
      optRoots ?? (mac ? const ['/opt/homebrew/opt', '/usr/local/opt'] : const <String>[]);
  for (final optRoot in homebrewOptRoots) {
    final dir = Directory(optRoot);
    if (!dir.existsSync()) continue;
    final jdks = dir
        .listSync()
        .whereType<Directory>()
        .where((d) => d.uri.pathSegments
            .where((s) => s.isNotEmpty)
            .last
            .startsWith('openjdk@'))
        .toList()
      ..sort((a, b) => b.path.compareTo(a.path));
    for (final jdk in jdks) {
      final candidate = '${jdk.path}/bin/java';
      if (File(candidate).existsSync()) return candidate;
    }
  }

  final lookup = which ??
      (String name) async {
        try {
          final result = await runProcess('which', [name],
              timeout: const Duration(seconds: 4));
          if (result.exitCode != 0) return null;
          final path = result.stdout.toString().split('\n').first.trim();
          return path.isEmpty ? null : path;
        } catch (_) {
          return null;
        }
      };

  final fromPath = await lookup('java');
  if (fromPath == null || fromPath.isEmpty) return null;
  if (mac && fromPath == '/usr/bin/java') {
    final valid = await (hasMacJavaRuntime ?? _defaultHasMacJavaRuntime)();
    if (!valid) return null;
  }
  return fromPath;
}
