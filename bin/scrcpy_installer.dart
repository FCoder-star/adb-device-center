import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'process_runner.dart';
import 'runtime_paths.dart';

typedef OfficialScrcpyInstallFn = Future<void> Function(
  void Function(String line) log,
);

/// Maps runtime host architecture (`arm64` / `x86_64`) to the asset prefix used
/// by official Genymobile/scrcpy macOS release tarballs.
String scrcpyMacAssetPrefix(String arch) =>
    arch == 'arm64' ? 'scrcpy-macos-aarch64-' : 'scrcpy-macos-x86_64-';

/// Parses a standard `SHA256SUMS.txt` file and returns the expected lowercase
/// hex digest for [assetName], or null if not listed.
String? parseSha256Sums(String content, String assetName) {
  final pattern = RegExp(r'^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$');
  for (final rawLine in content.split('\n')) {
    final match = pattern.firstMatch(rawLine.trim());
    if (match == null) continue;
    final name = match.group(2)!.split('/').last;
    if (name == assetName) return match.group(1)!.toLowerCase();
  }
  return null;
}

Future<String> _computeSha256(File file) async {
  final shasum = findStandardExecutable('shasum');
  if (shasum != null) {
    final result = await runProcess(
      shasum,
      ['-a', '256', file.path],
      timeout: const Duration(minutes: 2),
    );
    if (result.exitCode == 0) {
      final hash = RegExp(r'^[a-fA-F0-9]{64}')
          .firstMatch(result.stdout.toString())
          ?.group(0);
      if (hash != null) return hash.toLowerCase();
    }
  }
  final sha256sum = findStandardExecutable('sha256sum');
  if (sha256sum != null) {
    final result = await runProcess(
      sha256sum,
      [file.path],
      timeout: const Duration(minutes: 2),
    );
    if (result.exitCode == 0) {
      final hash = RegExp(r'^[a-fA-F0-9]{64}')
          .firstMatch(result.stdout.toString())
          ?.group(0);
      if (hash != null) return hash.toLowerCase();
    }
  }
  throw StateError('未找到 shasum/sha256sum，无法校验安装包完整性。');
}

Future<void> _downloadToFile(
  HttpClient client,
  Uri uri,
  File destination, {
  int maxBytes = 128 * 1024 * 1024,
  Duration timeout = const Duration(minutes: 8),
}) async {
  final request = await client.getUrl(uri).timeout(const Duration(seconds: 20));
  request.headers.set(HttpHeaders.userAgentHeader, 'Device-Center');
  request.headers.set(HttpHeaders.acceptHeader, '*/*');
  final response = await request.close().timeout(const Duration(seconds: 30));
  if (response.statusCode != HttpStatus.ok) {
    await response.drain<void>();
    throw StateError('下载失败（HTTP ${response.statusCode}）：$uri');
  }
  final sink = destination.openWrite();
  var received = 0;
  try {
    await for (final chunk in response.timeout(timeout)) {
      received += chunk.length;
      if (received > maxBytes) {
        throw StateError('下载文件超过允许大小上限（128 MiB），已中止。');
      }
      sink.add(chunk);
    }
    await sink.flush();
  } finally {
    await sink.close();
  }
}

/// Downloads, SHA-256 verifies, and extracts the official Genymobile/scrcpy
/// macOS prebuilt tarball for [arch] (`arm64` or `x86_64`) into [installDir].
/// Completely bypasses Homebrew (essential on Intel Macs where Homebrew bottles
/// are no longer published).
Future<void> installOfficialScrcpyRelease({
  required Directory installDir,
  required String arch,
  required void Function(String line) log,
  Uri? releaseApiUri,
  Duration timeout = const Duration(minutes: 8),
}) async {
  final apiUri =
      releaseApiUri ??
      Uri.parse('https://api.github.com/repos/Genymobile/scrcpy/releases/latest');
  final prefix = scrcpyMacAssetPrefix(arch);
  final client = HttpClient()
    ..connectionTimeout = const Duration(seconds: 20)
    ..autoUncompress = true;
  final temp = await Directory.systemTemp.createTemp('device-center-scrcpy-');
  try {
    log('正在查询 Genymobile/scrcpy 官方最新版本（架构：$arch）…');
    final metaRequest =
        await client.getUrl(apiUri).timeout(const Duration(seconds: 20));
    metaRequest.headers.set(HttpHeaders.userAgentHeader, 'Device-Center');
    metaRequest.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');
    final metaResponse =
        await metaRequest.close().timeout(const Duration(seconds: 20));
    final metaBody = await metaResponse
        .transform(const Utf8Decoder(allowMalformed: true))
        .join();
    if (metaResponse.statusCode != HttpStatus.ok) {
      throw StateError(
        '查询官方版本信息失败（HTTP ${metaResponse.statusCode}）。请检查网络连接或代理设置。',
      );
    }
    final decoded = jsonDecode(metaBody);
    if (decoded is! Map<String, dynamic>) {
      throw StateError('官方版本接口返回了无效格式。');
    }
    final tag = decoded['tag_name']?.toString() ?? 'latest';
    final assets = decoded['assets'];
    if (assets is! List<dynamic>) {
      throw StateError('官方发布信息中未找到可用安装包列表。');
    }
    Map<String, dynamic>? tarballAsset;
    Map<String, dynamic>? checksumAsset;
    for (final raw in assets) {
      if (raw is! Map<String, dynamic>) continue;
      final name = raw['name']?.toString() ?? '';
      if (name.startsWith(prefix) && name.endsWith('.tar.gz')) {
        tarballAsset = raw;
      } else if (name == 'SHA256SUMS.txt') {
        checksumAsset = raw;
      }
    }
    if (tarballAsset == null) {
      throw StateError('官方发布 $tag 中未找到适配 $arch 架构的 macOS 预编译包（$prefix*.tar.gz）。');
    }
    final assetName = tarballAsset['name'].toString();
    final downloadUrl = tarballAsset['browser_download_url']?.toString() ?? '';
    if (downloadUrl.isEmpty) {
      throw StateError('官方发布 $tag 缺少下载链接。');
    }
    final archiveFile = File('${temp.path}${Platform.pathSeparator}$assetName');
    log('正在下载官方独立包 $assetName（无需 Homebrew）…');
    await _downloadToFile(
      client,
      Uri.parse(downloadUrl),
      archiveFile,
      timeout: timeout,
    );
    log('下载完成（${(await archiveFile.length() / (1024 * 1024)).toStringAsFixed(1)} MiB）。');

    if (checksumAsset != null &&
        (checksumAsset['browser_download_url']?.toString().isNotEmpty ?? false)) {
      log('正在校验 SHA-256 摘要…');
      final sumsFile = File('${temp.path}${Platform.pathSeparator}SHA256SUMS.txt');
      await _downloadToFile(
        client,
        Uri.parse(checksumAsset['browser_download_url'].toString()),
        sumsFile,
        maxBytes: 256 * 1024,
        timeout: const Duration(seconds: 30),
      );
      final expected = parseSha256Sums(await sumsFile.readAsString(), assetName);
      if (expected == null) {
        throw StateError('SHA256SUMS.txt 中未包含 $assetName 的校验记录，已中止安装。');
      }
      final actual = await _computeSha256(archiveFile);
      if (actual != expected) {
        throw StateError('安装包 SHA-256 校验不匹配（期望 $expected，实际 $actual），已中止安装。');
      }
      log('SHA-256 校验通过。');
    }

    final extractDir = Directory('${temp.path}${Platform.pathSeparator}extract');
    await extractDir.create(recursive: true);
    final tar = findStandardExecutable('tar') ?? '/usr/bin/tar';
    log('正在解压官方包…');
    final extracted = await runProcess(
      tar,
      ['-xzf', archiveFile.path, '-C', extractDir.path],
      timeout: const Duration(minutes: 2),
    );
    if (extracted.exitCode != 0) {
      throw StateError('解压 scrcpy 安装包失败：${extracted.stderr}');
    }

    Directory? payloadDir;
    if (File('${extractDir.path}${Platform.pathSeparator}scrcpy').existsSync()) {
      payloadDir = extractDir;
    } else {
      for (final entity in extractDir.listSync().whereType<Directory>()) {
        if (File('${entity.path}${Platform.pathSeparator}scrcpy').existsSync()) {
          payloadDir = entity;
          break;
        }
      }
    }
    if (payloadDir == null) {
      throw StateError('解压结果中未找到 scrcpy 可执行文件。');
    }

    await installDir.parent.create(recursive: true);
    final stagingDir = Directory(
      '${installDir.parent.path}${Platform.pathSeparator}.scrcpy-staging-${DateTime.now().millisecondsSinceEpoch}',
    );
    if (stagingDir.existsSync()) await stagingDir.delete(recursive: true);
    await _copyDirectory(payloadDir, stagingDir);

    final chmod = findStandardExecutable('chmod') ?? '/bin/chmod';
    final scrcpyBin = File('${stagingDir.path}${Platform.pathSeparator}scrcpy');
    await runProcess(chmod, ['+x', scrcpyBin.path], timeout: const Duration(seconds: 10));

    if (Platform.isMacOS && File('/usr/bin/xattr').existsSync()) {
      try {
        await runProcess(
          '/usr/bin/xattr',
          ['-dr', 'com.apple.quarantine', stagingDir.path],
          timeout: const Duration(seconds: 10),
        );
      } catch (_) {}
    }

    final backupDir = Directory(
      '${installDir.parent.path}${Platform.pathSeparator}.scrcpy-backup-${DateTime.now().millisecondsSinceEpoch}',
    );
    if (installDir.existsSync()) {
      await installDir.rename(backupDir.path);
    }
    try {
      await stagingDir.rename(installDir.path);
    } catch (_) {
      if (backupDir.existsSync() && !installDir.existsSync()) {
        await backupDir.rename(installDir.path);
      }
      rethrow;
    }
    if (backupDir.existsSync()) {
      try {
        await backupDir.delete(recursive: true);
      } catch (_) {}
    }
    log('已安装到：${installDir.path}');
  } finally {
    client.close(force: true);
    if (temp.existsSync()) {
      try {
        await temp.delete(recursive: true);
      } catch (_) {}
    }
  }
}

Future<void> _copyDirectory(Directory source, Directory destination) async {
  await destination.create(recursive: true);
  await for (final entity in source.list(followLinks: false)) {
    final name = entity.uri.pathSegments.where((s) => s.isNotEmpty).last;
    final targetPath = '${destination.path}${Platform.pathSeparator}$name';
    if (entity is File) {
      await entity.copy(targetPath);
    } else if (entity is Link) {
      await Link(targetPath).create(await entity.target());
    } else if (entity is Directory) {
      await _copyDirectory(entity, Directory(targetPath));
    }
  }
}

class ScrcpyInstaller {
  ScrcpyInstaller({
    required this.findBrew,
    required this.health,
    this.installOfficial,
    this.timeout = const Duration(minutes: 10),
    this.hostArch,
    this.installDirPath,
  });

  final Future<String?> Function() findBrew;
  final Future<Map<String, Object?>> Function() health;
  final OfficialScrcpyInstallFn? installOfficial;
  final Duration timeout;
  final String? hostArch;
  final String? installDirPath;

  String status = 'idle';
  String? error;
  final logs = <String>[];
  Future<void>? task;
  Process? _activeProcess;
  bool _cancelled = false;

  Future<Map<String, Object?>> snapshot() async {
    final hasOfficial = installOfficial != null;
    final hasBrew = hasOfficial ? true : await findBrew() != null;
    return {
      'status': status,
      'error': error,
      'logs': logs.toList(),
      'available': hasOfficial || hasBrew,
      'method': hasOfficial ? 'official' : 'brew',
      if (hostArch != null) 'arch': hostArch,
      if (installDirPath != null) 'installDir': installDirPath,
    };
  }

  Future<Map<String, Object?>> start() async {
    if (status == 'installing') return snapshot();
    status = 'installing';
    error = null;
    _cancelled = false;
    logs.clear();
    task = _install();
    return snapshot();
  }

  void cancel() {
    _cancelled = true;
    _activeProcess?.kill(ProcessSignal.sigterm);
  }

  void log(String line) {
    logs.add(line.length > 2000 ? line.substring(0, 2000) : line);
    if (logs.length > 200) logs.removeAt(0);
  }

  Future<void> _install() async {
    try {
      if ((await health())['ready'] == true) {
        log('scrcpy 已安装，无需重复安装。');
        status = 'succeeded';
        return;
      }
      if (installOfficial != null) {
        await installOfficial!(log).timeout(
          timeout,
          onTimeout: () => throw StateError('官方安装包下载超时，请检查网络连接后重试。'),
        );
        if (_cancelled) throw StateError('安装已取消。');
        if ((await health())['ready'] != true) {
          throw StateError('官方包已解压，但 scrcpy 仍无法启动。请查看日志或检查系统安全设置。');
        }
        status = 'succeeded';
        log('安装完成，scrcpy 已就绪。');
        return;
      }

      final brew = await findBrew();
      if (brew == null) {
        throw StateError('未找到 Homebrew，请先从 https://brew.sh 安装 Homebrew，再重试。');
      }
      log('正在通过 Homebrew 安装 scrcpy 及依赖，请保持本地服务运行…');
      final process = await Process.start(
        brew,
        ['install', 'scrcpy'],
        runInShell: false,
        environment: {
          'NONINTERACTIVE': '1',
          'HOMEBREW_NO_AUTO_UPDATE': '1',
          'HOMEBREW_NO_INSTALL_CLEANUP': '1',
          'HOMEBREW_NO_ENV_HINTS': '1',
        },
      );
      _activeProcess = process;
      await process.stdin.close();
      final readers = [process.stdout, process.stderr].map((stream) async {
        await for (final line
            in stream
                .transform(const Utf8Decoder(allowMalformed: true))
                .transform(const LineSplitter())) {
          log(line);
        }
      }).toList();
      var timedOut = false;
      final exitCode = await process.exitCode.timeout(
        timeout,
        onTimeout: () async {
          timedOut = true;
          process.kill(ProcessSignal.sigkill);
          await process.exitCode;
          return 124;
        },
      );
      _activeProcess = null;
      await Future.wait(readers);
      if (_cancelled) throw StateError('安装已取消。');
      if (timedOut) {
        throw StateError('Homebrew 安装超时（可能正在从源码编译，尤其在 Intel Mac 上）。建议直接下载 Genymobile/scrcpy 官方预编译包。');
      }
      if (exitCode != 0) {
        final joined = logs.join('\n').toLowerCase();
        if (joined.contains('no bottle available')) {
          throw StateError('Homebrew 已停止提供当前 macOS 架构（Intel）的预编译包。请改用 Genymobile/scrcpy 官方发布页面下载独立包。');
        }
        throw StateError('安装失败（退出码 $exitCode）。请查看安装日志；若需要管理员权限，请在终端执行 brew install scrcpy。');
      }
      if ((await health())['ready'] != true) {
        throw StateError('安装命令完成，但 scrcpy 尚不可用。请查看日志，或在终端运行 brew upgrade scrcpy 后刷新状态。');
      }
      status = 'succeeded';
      log('安装完成，scrcpy 已就绪。');
    } catch (exception) {
      _activeProcess = null;
      error = exception.toString();
      status = 'failed';
      log(error!);
    }
  }
}
