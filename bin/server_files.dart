part of 'server.dart';

Future<Map<String, Object>> _pushFile(
  HttpRequest request,
  String serial,
) async {
  final encodedPath = request.headers.value('x-remote-path-encoded');
  final uploadPath = encodedPath == null
      ? request.headers.value('x-remote-path')
      : Uri.decodeComponent(encodedPath);
  if (_isIosSimulator(serial)) {
    final bundleId = request.headers.value('x-app-bundle-id');
    final relativePath = uploadPath;
    if (bundleId == null) throw ArgumentError('请选择目标 iOS 应用');
    _validatePackageName(bundleId);
    final destination = await _iosSandboxPath(
      serial,
      bundleId,
      relativePath,
      forWrite: true,
    );
    final temporary = await _receiveUpload(request, 'ios-upload');
    try {
      await destination.parent.create(recursive: true);
      await temporary.file.copy(destination.path);
      return {
        'success': true,
        'remotePath': relativePath!,
        'stdout': '已写入 $relativePath',
      };
    } finally {
      await temporary.directory.delete(recursive: true);
    }
  }
  _validateSerial(serial);
  final remotePath = uploadPath;
  _validateDownloadPath(remotePath);
  final temporary = await _receiveUpload(request, 'upload');
  try {
    final adb = await _requireAdb();
    final directory = remotePath!.substring(0, remotePath.lastIndexOf('/'));
    final mkdir = await _run(adb, [
      '-s', serial, 'shell', 'mkdir -p ${_shellQuote(directory)}',
    ]);
    if (mkdir.exitCode != 0) {
      throw StateError('无法创建目标目录：${mkdir.stderr}');
    }
    final result = await _run(adb, [
      '-s',
      serial,
      'push',
      temporary.file.path,
      remotePath,
    ], timeout: const Duration(minutes: 2));
    if (result.exitCode != 0)
      throw StateError(
        result.stderr.toString().trim().isEmpty
            ? result.stdout.toString()
            : result.stderr.toString(),
      );
    return {
      'success': true,
      'remotePath': remotePath,
      'stdout': result.stdout.toString(),
    };
  } finally {
    await temporary.directory.delete(recursive: true);
  }
}

Future<Map<String, Object?>> _listFiles(
  HttpRequest request,
  String serial,
) async {
  if (_isIosSimulator(serial)) {
    final bundleId = request.uri.queryParameters['package'];
    if (bundleId == null) throw ArgumentError('请选择目标 iOS 应用');
    _validatePackageName(bundleId);
    final relative = request.uri.queryParameters['path'] ?? 'Documents';
    final directory =
        await _iosSandboxPath(serial, bundleId, relative) as Directory;
    if (!directory.existsSync() ||
        directory.statSync().type != FileSystemEntityType.directory) {
      throw StateError('目录不存在');
    }
    final entries = <Map<String, Object>>[];
    await for (final entity in directory.list(followLinks: false)) {
      final type = await FileSystemEntity.type(entity.path, followLinks: false);
      if (type == FileSystemEntityType.link) continue;
      final name = entity.uri.pathSegments
          .where((part) => part.isNotEmpty)
          .last;
      final child = relative.isEmpty ? name : '$relative/$name';
      entries.add({
        'name': name,
        'path': child,
        'isDirectory': type == FileSystemEntityType.directory,
      });
    }
    entries.sort((left, right) {
      final byType = (left['isDirectory'] == true ? 0 : 1).compareTo(
        right['isDirectory'] == true ? 0 : 1,
      );
      return byType != 0
          ? byType
          : (left['name'] as String).compareTo(right['name'] as String);
    });
    final normalized = relative.replaceAll(RegExp(r'/+$'), '');
    final slash = normalized.lastIndexOf('/');
    final parent =
        const {'Documents', 'Library/Caches', 'tmp'}.contains(normalized)
        ? null
        : (slash < 0 ? null : normalized.substring(0, slash));
    return {'path': normalized, 'parent': parent, 'entries': entries};
  }
  _validateSerial(serial);
  final directory = _validateDownloadDirectory(
    request.uri.queryParameters['path'],
  );
  final adb = await _requireAdb();
  final result = await _run(adb, [
    '-s',
    serial,
    'shell',
    'ls',
    '-1p',
    directory,
  ]);
  if (result.exitCode != 0)
    throw StateError(
      result.stderr.toString().trim().isEmpty
          ? result.stdout.toString()
          : result.stderr.toString(),
    );
  final entries = <Map<String, Object>>[];
  for (final rawLine in (result.stdout as String).split('\n')) {
    final line = rawLine.trim();
    if (line.isEmpty || line == '.' || line == '..' || line.contains('/'))
      continue;
    entries.add({
      'name': line,
      'path': '$directory/$line',
      'isDirectory': false,
    });
  }
  final directoriesResult = await _run(adb, [
    '-s',
    serial,
    'shell',
    'ls',
    '-1p',
    directory,
  ]);
  if (directoriesResult.exitCode == 0) {
    entries.clear();
    for (final rawLine in (directoriesResult.stdout as String).split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty || line == '.' || line == '..') continue;
      final isDirectory = line.endsWith('/');
      final name = isDirectory ? line.substring(0, line.length - 1) : line;
      if (name.isEmpty || name.contains('/')) continue;
      entries.add({
        'name': name,
        'path': '$directory/$name',
        'isDirectory': isDirectory,
      });
    }
  }
  entries.sort((left, right) {
    final leftDirectory = left['isDirectory'] == true;
    final rightDirectory = right['isDirectory'] == true;
    if (leftDirectory != rightDirectory) return leftDirectory ? -1 : 1;
    return (left['name'] as String).compareTo(right['name'] as String);
  });
  final root = _downloadRoot(directory);
  final parent = directory == root
      ? null
      : directory.substring(0, directory.lastIndexOf('/'));
  return {'path': directory, 'parent': parent, 'entries': entries};
}

Future<void> _pullFile(HttpRequest request, String serial) async {
  if (_isIosSimulator(serial)) {
    final bundleId = request.uri.queryParameters['package'];
    final relativePath = request.uri.queryParameters['path'];
    if (bundleId == null) throw ArgumentError('请选择目标 iOS 应用');
    _validatePackageName(bundleId);
    final file = await _iosSandboxPath(serial, bundleId, relativePath) as File;
    if (!file.existsSync() ||
        file.statSync().type != FileSystemEntityType.file) {
      throw StateError('文件不存在或不是普通文件');
    }
    final filename = file.uri.pathSegments.last;
    request.response.headers.contentType = ContentType.binary;
    request.response.headers.set(
      'content-disposition',
      'attachment; filename="${Uri.encodeComponent(filename)}"',
    );
    request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
    await request.response.addStream(file.openRead());
    await request.response.close();
    return;
  }
  _validateSerial(serial);
  final remotePath = request.uri.queryParameters['path'];
  _validateDownloadPath(remotePath);
  final temporaryDirectory = await Directory.systemTemp.createTemp(
    'adb-device-center-pull-',
  );
  final destination = File(
    '${temporaryDirectory.path}${Platform.pathSeparator}download.bin',
  );
  try {
    final adb = await _requireAdb();
    final result = await _run(adb, [
      '-s',
      serial,
      'pull',
      remotePath!,
      destination.path,
    ], timeout: const Duration(minutes: 2));
    if (result.exitCode != 0 || !destination.existsSync())
      throw StateError(
        result.stderr.toString().trim().isEmpty
            ? result.stdout.toString()
            : result.stderr.toString(),
      );
    final filename = _safeDownloadName(remotePath);
    request.response.headers.contentType = ContentType.binary;
    request.response.headers.set(
      'content-disposition',
      'attachment; filename="$filename"',
    );
    request.response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
    await request.response.addStream(destination.openRead());
    await request.response.close();
  } finally {
    await temporaryDirectory.delete(recursive: true);
  }
}

Future<Map<String, Object>> _installApk(
  HttpRequest request,
  String serial,
) async {
  if (_isIosSimulator(serial)) {
    final filename = Uri.decodeComponent(
      request.headers.value('x-file-name') ?? 'application.zip',
    );
    if (!filename.toLowerCase().endsWith('.zip')) {
      throw ArgumentError('网页上传 iOS App 请使用包含单个 .app 的 ZIP 文件');
    }
    final temporary = await _receiveUpload(
      request,
      'ios-install',
      extension: '.zip',
    );
    return await installIosArchive(temporary, (appPath) => _installIosApp(serial, appPath));
  }
  _validateSerial(serial);
  final filename = Uri.decodeComponent(
    request.headers.value('x-file-name') ?? 'application.apk',
  );
  if (!filename.toLowerCase().endsWith('.apk'))
    throw ArgumentError('请选择 .apk 文件');
  final temporary = await _receiveUpload(request, 'install', extension: '.apk');
  try {
    final replace = request.headers.value('x-replace-existing') != 'false';
    return await _installApkFile(serial, temporary.file.path, replace);
  } finally {
    await temporary.directory.delete(recursive: true);
  }
}

Future<Map<String, Object>> _installLocalApk(
  Map<String, dynamic> body,
  String serial,
) async {
  if (_isIosSimulator(serial)) {
    final localPath = body['localPath'] as String?;
    if (localPath == null || !localPath.toLowerCase().endsWith('.app')) {
      throw ArgumentError('请输入为 iOS Simulator 构建的 .app 目录路径');
    }
    final app = Directory(localPath);
    if (!app.existsSync()) throw ArgumentError('本地 .app 目录不存在或不可读取');
    return _installIosApp(serial, app.absolute.path);
  }
  _validateSerial(serial);
  final localPath = body['localPath'] as String?;
  final replace = body['replaceExisting'] != false;
  if (localPath == null || !localPath.toLowerCase().endsWith('.apk'))
    throw ArgumentError('请输入 .apk 文件路径');
  final file = File(localPath);
  if (!file.existsSync() || file.statSync().type != FileSystemEntityType.file) {
    throw ArgumentError('本地 APK 文件不存在或不可读取');
  }
  return _installApkFile(serial, file.absolute.path, replace);
}

Future<Map<String, Object>> _installIosApp(
  String serial,
  String appPath,
) async {
  final result = await _run('/usr/bin/xcrun', [
    'simctl',
    'install',
    _iosUdid(serial),
    appPath,
  ], timeout: const Duration(minutes: 3));
  return {
    'success': result.exitCode == 0,
    'stdout': result.stdout.toString(),
    'stderr': result.stderr.toString(),
    'exitCode': result.exitCode,
  };
}

Future<FileSystemEntity> _iosSandboxPath(
  String serial,
  String bundleId,
  String? relativePath, {
  bool forWrite = false,
}) async {
  final relative = (relativePath ?? '').replaceAll('\\', '/');
  if (relative.isEmpty ||
      relative.startsWith('/') ||
      relative.contains('\x00')) {
    throw ArgumentError('iOS 沙盒路径无效');
  }
  final segments = relative.split('/');
  if (segments.any((part) => part.isEmpty || part == '.' || part == '..')) {
    throw ArgumentError('iOS 沙盒路径无效');
  }
  final allowed =
      relative == 'Documents' ||
      relative.startsWith('Documents/') ||
      relative == 'Library/Caches' ||
      relative.startsWith('Library/Caches/') ||
      relative == 'tmp' ||
      relative.startsWith('tmp/');
  if (!allowed) throw ArgumentError('只允许访问 Documents、Library/Caches 和 tmp');
  final result = await _run('/usr/bin/xcrun', [
    'simctl',
    'get_app_container',
    _iosUdid(serial),
    bundleId,
    'data',
  ]);
  if (result.exitCode != 0) throw StateError(result.stderr.toString());
  final root = Directory(
    (result.stdout as String).trim(),
  ).resolveSymbolicLinksSync();
  final candidate =
      '$root${Platform.pathSeparator}${segments.join(Platform.pathSeparator)}';
  final checkPath = forWrite ? File(candidate).parent.path : candidate;
  var existingAncestor = Directory(checkPath);
  while (!existingAncestor.existsSync() && existingAncestor.path != root) {
    existingAncestor = existingAncestor.parent;
  }
  if (!existingAncestor.existsSync()) throw ArgumentError('应用沙盒根目录不存在');
  final resolved = existingAncestor.resolveSymbolicLinksSync();
  if (resolved != root &&
      !resolved.startsWith('$root${Platform.pathSeparator}')) {
    throw ArgumentError('路径超出应用沙盒');
  }
  if (FileSystemEntity.typeSync(candidate, followLinks: false) ==
      FileSystemEntityType.notFound) {
    if (!forWrite) throw StateError('路径不存在');
    await Directory(checkPath).create(recursive: true);
  } else {
    final target = FileSystemEntity.isDirectorySync(candidate)
        ? Directory(candidate)
        : File(candidate);
    final targetResolved = target.resolveSymbolicLinksSync();
    if (targetResolved != root &&
        !targetResolved.startsWith('$root${Platform.pathSeparator}')) {
      throw ArgumentError('路径超出应用沙盒');
    }
  }
  return forWrite
      ? File(candidate)
      : FileSystemEntity.isDirectorySync(candidate)
      ? Directory(candidate)
      : File(candidate);
}

Future<Map<String, Object>> _installApkFile(
  String serial,
  String apkPath,
  bool replace,
) async {
  final adb = await _requireAdb();
  final result = await _run(adb, [
    '-s',
    serial,
    'install',
    if (replace) '-r',
    apkPath,
  ], timeout: const Duration(minutes: 3));
  return {
    'success':
        result.exitCode == 0 && result.stdout.toString().contains('Success'),
    'stdout': result.stdout.toString(),
    'stderr': result.stderr.toString(),
    'exitCode': result.exitCode,
  };
}

Future<TemporaryUpload> _receiveUpload(
  HttpRequest request,
  String prefix, {
  String extension = '',
}) => receiveUpload(request, prefix, contentLength: request.contentLength, extension: extension);


void _validateDownloadPath(String? path) {
  const roots = ['/sdcard/', '/storage/emulated/0/'];
  if (path == null ||
      !roots.any(path.startsWith) ||
      path.contains('..') ||
      path.endsWith('/')) {
    throw ArgumentError('文件路径必须位于模拟器共享存储目录');
  }
}

String _validateDownloadDirectory(String? path) {
  if (path == null || path.contains('..'))
    throw ArgumentError('目录必须位于模拟器共享存储目录');
  final normalized = path.replaceFirst(RegExp(r'/+$'), '');
  const roots = ['/sdcard', '/storage/emulated/0'];
  if (!roots.any(
    (root) => normalized == root || normalized.startsWith('$root/'),
  )) {
    throw ArgumentError('目录必须位于模拟器共享存储目录');
  }
  return normalized;
}

String _downloadRoot(String path) {
  return path.startsWith('/storage/emulated/0')
      ? '/storage/emulated/0'
      : '/sdcard';
}

String _safeDownloadName(String path) {
  final rawName = path.split('/').last;
  return RegExp(r'^[A-Za-z0-9._-]+$').hasMatch(rawName)
      ? rawName
      : 'download.bin';
}

