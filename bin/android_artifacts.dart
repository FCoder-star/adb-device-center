import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'process_runner.dart';
import 'runtime_paths.dart';
import 'uploads.dart';

Future<ProcessResult> artifactRun(String executable, List<String> args, {Duration timeout = const Duration(seconds: 30), bool binary = false, String? workingDirectory}) =>
    runProcess(executable, args, timeout: timeout, binary: binary, workingDirectory: workingDirectory);

Future<String?> artifactExecutable(String name) async {
  final bundled = RuntimePaths.current.findBundledExecutable(name);
  if (bundled != null) return bundled;
  try {
    final found = await artifactRun('which', [name], timeout: const Duration(seconds: 4));
    if (found.exitCode == 0) {
      final path = found.stdout.toString().split('\n').first.trim();
      if (path.isNotEmpty) return path;
    }
  } catch (_) {}
  return findStandardExecutable(name);
}

int _compareVersionDirs(Directory a, Directory b) {
  final aName = a.uri.pathSegments.where((s) => s.isNotEmpty).last;
  final bName = b.uri.pathSegments.where((s) => s.isNotEmpty).last;
  final aParts = RegExp(r'\d+').allMatches(aName).map((m) => int.parse(m.group(0)!)).toList();
  final bParts = RegExp(r'\d+').allMatches(bName).map((m) => int.parse(m.group(0)!)).toList();
  final count = aParts.length > bParts.length ? aParts.length : bParts.length;
  for (var i = 0; i < count; i++) {
    final left = i < aParts.length ? aParts[i] : 0;
    final right = i < bParts.length ? bParts[i] : 0;
    if (left != right) return right.compareTo(left);
  }
  return bName.compareTo(aName);
}

Future<String> androidBuildTool(String name) async {
  final home = Platform.environment['HOME'];
  for (final root in [Platform.environment['ANDROID_SDK_ROOT'], Platform.environment['ANDROID_HOME'], if (home != null) '$home/Library/Android/sdk', if (home != null) '$home/Android/Sdk']) {
    if (root == null || root.isEmpty) continue;
    final directory = Directory('$root/build-tools');
    if (!directory.existsSync()) continue;
    final versions = directory.listSync().whereType<Directory>().toList()..sort(_compareVersionDirs);
    for (final version in versions) {
      if (File('${version.path}/$name').existsSync()) return '${version.path}/$name';
    }
  }
  final fromPath = await artifactExecutable(name);
  if (fromPath != null) return fromPath;
  throw StateError('未找到 $name，请通过 Android Studio 的 SDK Manager 安装 Android SDK Build-Tools。');
}

Future<ProcessResult> runBundletool(List<String> arguments, {Duration timeout = const Duration(minutes: 8)}) async {
  final executable = await artifactExecutable('bundletool');
  if (executable != null) return artifactRun(executable, arguments, timeout: timeout);
  final jar = RuntimePaths.current.findBundletoolJar();
  if (jar == null) throw StateError('AAB 转换需要 bundletool。请将官方 bundletool-all.jar 放到工具目录，或设置 BUNDLETOOL_JAR 环境变量。');
  final java = await findJavaExecutable();
  if (java == null) throw StateError('未找到可用的 Java 运行环境，请安装 JDK 17+ 或 Android Studio（macOS 自带的 /usr/bin/java 占位程序无法运行）。');
  return artifactRun(java, ['-jar', jar, ...arguments], timeout: timeout);
}

Map<String, Object?> parseApkBadging(String text) {
  final packageLine = RegExp(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'", multiLine: true).firstMatch(text);
  if (packageLine == null) throw StateError('无法解析 APK 包名或版本，请确认文件是有效 APK');
  final package = packageLine.group(1)!;
  if (!RegExp(r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$').hasMatch(package)) throw StateError('APK 包名无效');
  final major = RegExp(r"versionCodeMajor='(\d+)'").firstMatch(text)?.group(1);
  final code = BigInt.parse(packageLine.group(2)!) + ((BigInt.tryParse(major ?? '') ?? BigInt.zero) << 32);
  final nativeLine = RegExp(r'^native-code:(.*)$', multiLine: true).firstMatch(text)?.group(1) ?? '';
  return {
    'packageName': package, 'versionCode': code.toString(), 'versionName': packageLine.group(3),
    'label': RegExp(r"^application-label:'([^']*)'", multiLine: true).firstMatch(text)?.group(1) ?? RegExp(r"^application: label='([^']*)'", multiLine: true).firstMatch(text)?.group(1),
    'minSdk': RegExp(r"^(?:sdkVersion|minSdkVersion):'([^']+)'", multiLine: true).firstMatch(text)?.group(1),
    'targetSdk': RegExp(r"^targetSdkVersion:'([^']+)'", multiLine: true).firstMatch(text)?.group(1),
    'permissions': (RegExp(r"^uses-permission(?:-sdk-\d+)?: name='([^']+)'", multiLine: true).allMatches(text).map((m) => m.group(1)!).toSet().toList()..sort()),
    'abis': (RegExp(r"'([^']+)'").allMatches(nativeLine).map((m) => m.group(1)!).toList()..sort()),
  };
}

String compareApkVersions(String incoming, String? installed) {
  if (installed == null) return 'new';
  final comparison = BigInt.parse(incoming).compareTo(BigInt.parse(installed));
  return comparison < 0 ? 'downgrade' : comparison > 0 ? 'upgrade' : 'same';
}

class _PreparedApk {
  _PreparedApk(this.directory, this.file, this.serial, this.metadata);
  final Directory directory;
  final File file;
  final String serial;
  final Map<String, Object?> metadata;
  final created = DateTime.now();
  bool busy = false;
}

class AndroidArtifacts {
  AndroidArtifacts(this.findAdb) {
    _cleanup = Timer.periodic(const Duration(minutes: 5), (_) => unawaited(prune()));
  }
  final Future<String> Function() findAdb;
  final _prepared = <String, _PreparedApk>{};
  late final Timer _cleanup;
  int _preparing = 0;

  Future<void> prune() async {
    for (final entry in _prepared.entries.toList()) {
      if (!entry.value.busy && DateTime.now().difference(entry.value.created).inMinutes >= 30) {
        _prepared.remove(entry.key);
        if (entry.value.directory.existsSync()) await entry.value.directory.delete(recursive: true);
      }
    }
  }
  Future<void> close() async {
    _cleanup.cancel();
    for (final entry in _prepared.entries.toList()) {
      if (!entry.value.busy && entry.value.directory.existsSync()) {
        await entry.value.directory.delete(recursive: true);
      }
      _prepared.remove(entry.key);
    }
  }

  Future<List<String>> signatures(String path) async {
    final tool = await androidBuildTool('apksigner');
    final result = await artifactRun(tool, ['verify', '--print-certs', path]);
    if (result.exitCode != 0) {
      final raw = '${result.stderr}\n${result.stdout}'.trim();
      final javaHint = formatJavaToolError('apksigner', raw);
      throw StateError(javaHint ?? '无法验证 APK 签名：${result.stderr}');
    }
    final values = RegExp(r'Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]+)').allMatches(result.stdout.toString()).map((m) => m.group(1)!.toLowerCase()).toList()..sort();
    if (values.isEmpty) throw StateError('未读取到 APK 签名');
    return values;
  }

  Future<Map<String, Object?>> installed(String serial, String package, Directory temp) async {
    final adb = await findAdb();
    final paths = await artifactRun(adb, ['-s', serial, 'shell', 'pm', 'path', package]);
    if (paths.exitCode != 0) throw StateError('无法读取手机应用：${paths.stderr}');
    final matches = RegExp(r'^package:(.+)$', multiLine: true).allMatches(paths.stdout.toString()).map((m) => m.group(1)!.trim()).toList();
    if (matches.isEmpty) return {'present': false};
    final details = await artifactRun(adb, ['-s', serial, 'shell', 'dumpsys', 'package', package]);
    final raw = details.stdout.toString();
    final code = RegExp(r'\bversionCode=(\d+)').firstMatch(raw)?.group(1);
    if (details.exitCode != 0 || code == null) throw StateError('已安装应用的版本读取失败，请重试');
    final result = <String, Object?>{'present': true, 'versionCode': code, 'versionName': RegExp(r'\bversionName=([^\s]+)').firstMatch(raw)?.group(1)};
    try {
      final remote = matches.firstWhere((path) => path.endsWith('/base.apk'), orElse: () => matches.first);
      if (!remote.startsWith('/') || remote.contains('\n')) throw StateError('应用路径无效');
      final base = File('${temp.path}/installed.apk');
      final pulled = await artifactRun(adb, ['-s', serial, 'pull', remote, base.path], timeout: const Duration(minutes: 2));
      if (pulled.exitCode != 0) throw StateError('无法读取已安装 APK 的签名');
      result['signatures'] = await signatures(base.path);
      await base.delete();
    } catch (error) { result['signatureWarning'] = error.toString(); }
    return result;
  }

  Future<Map<String, Object?>> prepare(HttpRequest request, String serial, {String? localPath, bool compareOnly = false}) async {
    if (_preparing + _prepared.length >= 5) throw StateError('待安装文件过多，请安装或清除已有预览后重试（预览 30 分钟后过期）');
    _preparing++;
    Directory? directory;
    try {
      final filename = localPath ?? Uri.decodeComponent(request.headers.value('x-file-name') ?? '');
      final aab = filename.toLowerCase().endsWith('.aab');
      if (!aab && !filename.toLowerCase().endsWith('.apk')) throw ArgumentError('请选择 APK 或 AAB 文件');
      File? localFile;
      if (localPath != null) {
        localFile = File(localPath);
        if (!localFile.existsSync() || localFile.statSync().type != FileSystemEntityType.file) {
          throw ArgumentError('本地安装包文件不存在或不可读取');
        }
      }
      directory = await Directory.systemTemp.createTemp('device-center-package-');
      final upload = File('${directory.path}/source.${aab ? 'aab' : 'apk'}');
      final stream = localFile == null ? request : localFile.openRead();
      await writeUpload(stream, upload, contentLength: localFile == null ? request.contentLength : await localFile.length());
      var apk = upload;
      if (aab) {
        final key = File('${Platform.environment['HOME']}/.android/debug.keystore');
        if (!key.existsSync()) throw StateError('未找到 ~/.android/debug.keystore，请先构建一次 Android 调试应用，生成调试签名后再转换 AAB。');
        final built = await runBundletool(['build-apks', '--bundle=${upload.path}', '--output=${directory.path}/bundle.apks', '--mode=universal', '--ks=${key.path}', '--ks-key-alias=androiddebugkey', '--ks-pass=pass:android', '--key-pass=pass:android']);
        if (built.exitCode != 0) {
          final raw = '${built.stderr}\n${built.stdout}'.trim();
          final javaHint = formatJavaToolError('bundletool', raw);
          throw StateError(javaHint ?? 'AAB 转换失败：$raw');
        }
        final unzip = await artifactExecutable('unzip');
        if (unzip == null) throw StateError('未找到 unzip，无法提取 AAB 转换结果');
        final extracted = await artifactRun(unzip, ['-j', '${directory.path}/bundle.apks', 'universal.apk', '-d', directory.path], timeout: const Duration(minutes: 2));
        apk = File('${directory.path}/universal.apk');
        if (extracted.exitCode != 0 || !apk.existsSync()) throw StateError('AAB 中未生成可安装的通用 APK');
      }
      final badging = await artifactRun(await androidBuildTool('aapt2'), ['dump', 'badging', apk.path]);
      if (badging.exitCode != 0) throw StateError('APK 解析失败：${badging.stderr}');
      final metadata = parseApkBadging(badging.stdout.toString());
      metadata['signatures'] = await signatures(apk.path);
      metadata['sizeBytes'] = await apk.length();
      metadata['filename'] = filename.split(RegExp(r'[/\\]')).last;
      metadata['sourceType'] = aab ? 'aab' : 'apk';
      if (compareOnly) {
        final hashTool = await artifactExecutable('shasum') ?? await artifactExecutable('sha256sum');
        if (hashTool != null) {
          final digest = await artifactRun(hashTool, [if (hashTool.endsWith('/shasum')) ...['-a', '256'], apk.path], timeout: const Duration(minutes: 2));
          if (digest.exitCode == 0) metadata['sha256'] = RegExp(r'^[a-fA-F0-9]{64}').firstMatch(digest.stdout.toString())?.group(0)?.toLowerCase();
        }
        await directory.delete(recursive: true);
        return metadata;
      }
      metadata['installed'] = await installed(serial, metadata['packageName'] as String, directory);
      final previous = metadata['installed'] as Map<String, Object?>;
      metadata['comparison'] = compareApkVersions(metadata['versionCode'] as String, previous['versionCode'] as String?);
      metadata['signatureMatch'] = previous['signatures'] == null ? null : jsonEncode(previous['signatures']) == jsonEncode(metadata['signatures']);
      final rng = Random.secure();
      final token = List.generate(24, (_) => rng.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
      _prepared[token] = _PreparedApk(directory, apk, serial, metadata);
      return {'token': token, 'serial': serial, ...metadata};
    } catch (_) { if (directory != null && directory.existsSync()) await directory.delete(recursive: true); rethrow; }
    finally { _preparing--; }
  }

  Future<void> discard(String serial, String token) async {
    final item = _prepared[token];
    if (item == null) return;
    if (item.serial != serial || item.busy) throw StateError('文件正在安装或不属于当前设备');
    _prepared.remove(token);
    await item.directory.delete(recursive: true);
  }

  Future<Map<String, Object?>> install(String serial, Map<String, dynamic> body) async {
    final token = body['token'];
    final item = _prepared[token];
    if (item == null || item.serial != serial || DateTime.now().difference(item.created).inMinutes >= 30) throw StateError('预览已过期或设备已切换，请重新解析文件');
    if (item.busy) throw StateError('此文件正在安装');
    item.busy = true;
    try {
      final current = await installed(serial, item.metadata['packageName'] as String, item.directory);
      final previous = item.metadata['installed'] as Map<String, Object?>;
      if (current['versionCode'] != previous['versionCode'] || current['present'] != previous['present'] || jsonEncode(current['signatures']) != jsonEncode(previous['signatures'])) throw StateError('设备上的应用已变化，请清除预览后重新解析');
      if (current['present'] == true && body['replace'] != true) throw StateError('同包名应用已安装，请勾选覆盖安装');
      final downgrade = compareApkVersions(item.metadata['versionCode'] as String, current['versionCode'] as String?) == 'downgrade';
      if (downgrade && body['allowDowngrade'] != true) throw StateError('检测到降级，请显式勾选允许尝试降级');
      final result = await artifactRun(await findAdb(), ['-s', serial, 'install', if (body['replace'] == true) '-r', if (downgrade) '-d', item.file.path], timeout: const Duration(minutes: 5));
      final output = '${result.stdout}\n${result.stderr}'.trim();
      final success = result.exitCode == 0 && output.contains('Success');
      return {'success': success, 'output': output, 'packageName': item.metadata['packageName'], 'hint': success ? '安装完成' : output.contains('UPDATE_INCOMPATIBLE') ? '签名不一致，不能覆盖。请使用相同签名的安装包；不会自动卸载现有应用。' : output.contains('VERSION_DOWNGRADE') ? '设备拒绝降级，通常只允许调试应用降级。现有应用数据未被主动清除。' : '安装失败，请查看输出。不会自动卸载现有应用。'};
    } finally { item.busy = false; }
  }
}
