import 'dart:convert';
import 'dart:io';
import '../bin/runtime_paths.dart';
import '../bin/scrcpy.dart';
import '../bin/scrcpy_installer.dart';

void check(bool condition, String name) {
  if (!condition) throw StateError(name);
  stdout.writeln('PASS $name');
}

Future<void> main() async {
  final temp = await Directory.systemTemp.createTemp('macos-compat-test-');
  try {
    // 1. RuntimePaths in development mode vs compiled macOS .app bundle mode
    final dev = RuntimePaths.resolve(
      environment: {'HOME': '/Users/tester'},
      scriptPath: '/repo/bin/server.dart',
      executablePath: '/opt/dart/bin/dart',
      isMacOS: true,
      platformVersion: '3.6.0 (stable) on "macos_arm64"',
    );
    check(!dev.isAppBundle, 'dev mode is not app bundle');
    check(dev.publicDir == '/repo/public', 'dev mode resolves repo public dir');
    check(dev.dataDir == '/repo/.device-center', 'dev mode resolves repo data dir');
    check(dev.hostArch == 'arm64', 'detects arm64 host arch');

    final appBundle = RuntimePaths.resolve(
      environment: {'HOME': '/Users/inteluser'},
      scriptPath: '/Applications/Device Center.app/Contents/MacOS/server-x64',
      executablePath: '/Applications/Device Center.app/Contents/MacOS/server-x64',
      isMacOS: true,
      platformVersion: '3.6.0 (stable) on "macos_x64"',
    );
    check(appBundle.isAppBundle, 'detects compiled .app bundle mode');
    check(
      appBundle.publicDir == '/Applications/Device Center.app/Contents/Resources/public',
      'app bundle serves public from Contents/Resources/public',
    );
    check(
      appBundle.dataDir == '/Users/inteluser/Library/Application Support/Device Center',
      'app bundle stores writable data in Application Support, not inside .app',
    );
    check(
      appBundle.toolsDir == '/Applications/Device Center.app/Contents/Resources/tools',
      'app bundle resolves read-only tools from Contents/Resources/tools',
    );
    check(appBundle.hostArch == 'x86_64', 'detects x86_64 Intel host arch');
    check(
      appBundle.bundledBinDirs.contains(
        '/Applications/Device Center.app/Contents/Resources/tools/scrcpy-x86_64',
      ),
      'app bundle searches arch-specific scrcpy directory',
    );

    final overridden = RuntimePaths.resolve(
      environment: {
        'HOME': '/Users/inteluser',
        'DEVICE_CENTER_PUBLIC_DIR': '${temp.path}/custom-public',
        'DEVICE_CENTER_DATA_DIR': '${temp.path}/custom-data',
        'DEVICE_CENTER_TOOLS_DIR': '${temp.path}/custom-tools',
        'DEVICE_CENTER_BUNDLED_BIN_DIRS': '${temp.path}/extra-bin',
      },
      scriptPath: '/Applications/Device Center.app/Contents/MacOS/server-x64',
      executablePath: '/Applications/Device Center.app/Contents/MacOS/server-x64',
      isMacOS: true,
    );
    check(
      overridden.publicDir == '${temp.path}/custom-public' &&
          overridden.dataDir == '${temp.path}/custom-data' &&
          overridden.toolsDir == '${temp.path}/custom-tools' &&
          overridden.bundledBinDirs.first == '${temp.path}/extra-bin',
      'environment overrides take precedence for all runtime dirs',
    );

    // 2. macOS /usr/bin/java stub rejection and JVM scanning
    final noJava = await findJavaExecutable(
      environment: {'HOME': temp.path},
      isMacOS: true,
      directCandidates: const [],
      jvmRoots: const [],
      optRoots: const [],
      which: (name) async => name == 'java' ? '/usr/bin/java' : null,
      hasMacJavaRuntime: () async => false,
    );
    check(noJava == null, 'rejects macOS /usr/bin/java stub when no JVM exists');

    final realMacJava = await findJavaExecutable(
      environment: {'HOME': temp.path},
      isMacOS: true,
      directCandidates: const [],
      jvmRoots: const [],
      optRoots: const [],
      which: (name) async => name == 'java' ? '/usr/bin/java' : null,
      hasMacJavaRuntime: () async => true,
    );
    check(realMacJava == '/usr/bin/java', 'accepts /usr/bin/java when java_home succeeds');

    final jvmRoot = Directory('${temp.path}/jvms');
    final jdk17 = File('${jvmRoot.path}/temurin-17.jdk/Contents/Home/bin/java');
    final jdk21 = File('${jvmRoot.path}/temurin-21.jdk/Contents/Home/bin/java');
    await jdk17.create(recursive: true);
    await jdk21.create(recursive: true);
    final scanned = await findJavaExecutable(
      environment: {'HOME': temp.path},
      isMacOS: true,
      directCandidates: const [],
      jvmRoots: [jvmRoot.path],
      optRoots: const [],
      which: (_) async => null,
    );
    check(scanned == jdk21.path, 'scans JavaVirtualMachines and prefers newer JDK');

    // 3. Process & Java error formatting
    check(
      formatProcessError('Bad CPU type in executable', toolName: 'scrcpy').contains('CPU 架构'),
      'formats wrong CPU architecture error',
    );
    check(
      formatProcessError('dyld: Library not loaded: /usr/local/opt/ffmpeg/lib.dylib', toolName: 'scrcpy').contains('动态库'),
      'formats broken dylib error',
    );
    check(
      formatJavaToolError('bundletool', 'java.lang.UnsupportedClassVersionError')!.contains('JDK 17+'),
      'formats UnsupportedClassVersionError',
    );
    check(
      formatJavaToolError('apksigner', 'Unable to locate a Java Runtime')!.contains('/usr/bin/java'),
      'formats macOS Java Runtime missing error',
    );

    // 4. ScrcpyManager broken dylib health + SCRCPY_SERVER_PATH discovery
    final brokenDir = Directory('${temp.path}/broken-scrcpy')..createSync();
    final brokenScrcpy = File('${brokenDir.path}/scrcpy');
    await brokenScrcpy.writeAsString(
      '#!/bin/sh\necho "dyld: Library not loaded: /usr/local/opt/sdl2/libSDL2.dylib" >&2\nexit 134\n',
    );
    await Process.run('/bin/chmod', ['+x', brokenScrcpy.path]);
    final brokenManager = ScrcpyManager(
      findExecutable: () async => brokenScrcpy.path,
      findAdb: () async => '/usr/bin/true',
    );
    final brokenHealth = await brokenManager.health();
    check(
      brokenHealth['ready'] == false &&
          brokenHealth['message'].toString().contains('动态库') &&
          !brokenHealth['message'].toString().contains('brew upgrade'),
      'broken dylib scrcpy does not misreport brew upgrade',
    );

    final siblingServer = File('${brokenDir.path}/scrcpy-server')..writeAsStringSync('stub');
    final env = ScrcpyManager.processEnvironment(brokenScrcpy.path, '/tmp/adb');
    check(
      env['ADB'] == '/tmp/adb' && env['SCRCPY_SERVER_PATH'] == siblingServer.path,
      'sets SCRCPY_SERVER_PATH when sibling scrcpy-server exists',
    );

    // 5. Official scrcpy release tarball download + SHA-256 verification + extraction
    final payloadRoot = Directory('${temp.path}/tar-src/scrcpy-macos-x86_64-v9.9.9')
      ..createSync(recursive: true);
    final fakeBin = File('${payloadRoot.path}/scrcpy')
      ..writeAsStringSync('#!/bin/sh\necho "scrcpy 9.9.9"\n');
    await Process.run('/bin/chmod', ['+x', fakeBin.path]);
    File('${payloadRoot.path}/scrcpy-server').writeAsStringSync('fake-server-jar');
    final tarball = File('${temp.path}/scrcpy-macos-x86_64-v9.9.9.tar.gz');
    final tarCreate = await Process.run(
      'tar',
      ['-czf', tarball.path, '-C', '${temp.path}/tar-src', 'scrcpy-macos-x86_64-v9.9.9'],
    );
    check(tarCreate.exitCode == 0, 'created fixture scrcpy tarball');

    final hashResult = await Process.run(
      File('/usr/bin/sha256sum').existsSync() ? '/usr/bin/sha256sum' : 'shasum',
      File('/usr/bin/sha256sum').existsSync() ? [tarball.path] : ['-a', '256', tarball.path],
    );
    final actualSha = RegExp(r'^[a-fA-F0-9]{64}').firstMatch(hashResult.stdout.toString())!.group(0)!.toLowerCase();
    var servedSums = '$actualSha  scrcpy-macos-x86_64-v9.9.9.tar.gz\n';

    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      final base = 'http://127.0.0.1:${server.port}';
      if (request.uri.path == '/releases/latest') {
        request.response.headers.contentType = ContentType.json;
        request.response.write(jsonEncode({
          'tag_name': 'v9.9.9',
          'assets': [
            {
              'name': 'scrcpy-macos-x86_64-v9.9.9.tar.gz',
              'browser_download_url': '$base/download/x64.tar.gz',
            },
            {
              'name': 'SHA256SUMS.txt',
              'browser_download_url': '$base/download/SHA256SUMS.txt',
            },
          ],
        }));
      } else if (request.uri.path == '/download/x64.tar.gz') {
        request.response.headers.contentType = ContentType.binary;
        await request.response.addStream(tarball.openRead());
      } else if (request.uri.path == '/download/SHA256SUMS.txt') {
        request.response.headers.contentType = ContentType.text;
        request.response.write(servedSums);
      } else {
        request.response.statusCode = HttpStatus.notFound;
      }
      await request.response.close();
    });

    try {
      final installDir = Directory('${temp.path}/installed-scrcpy');
      final logs = <String>[];
      await installOfficialScrcpyRelease(
        installDir: installDir,
        arch: 'x86_64',
        log: logs.add,
        releaseApiUri: Uri.parse('http://127.0.0.1:${server.port}/releases/latest'),
      );
      check(
        File('${installDir.path}/scrcpy').existsSync() &&
            File('${installDir.path}/scrcpy-server').existsSync(),
        'official release installer verifies SHA-256 and extracts x86_64 scrcpy',
      );
      check(logs.any((l) => l.contains('SHA-256 校验通过')), 'logs SHA-256 verification success');

      // Test SHA-256 mismatch aborts cleanly
      servedSums = '${'0' * 64}  scrcpy-macos-x86_64-v9.9.9.tar.gz\n';
      final badDir = Directory('${temp.path}/bad-scrcpy');
      var rejected = false;
      try {
        await installOfficialScrcpyRelease(
          installDir: badDir,
          arch: 'x86_64',
          log: (_) {},
          releaseApiUri: Uri.parse('http://127.0.0.1:${server.port}/releases/latest'),
        );
      } on StateError catch (error) {
        rejected = error.message.contains('SHA-256 校验不匹配');
      }
      check(rejected && !badDir.existsSync(), 'rejects corrupted tarball on SHA-256 mismatch');
    } finally {
      await server.close(force: true);
    }

    // 6. ScrcpyInstaller official method snapshot + Intel no-bottle Homebrew diagnostic
    final officialInstaller = ScrcpyInstaller(
      findBrew: () async => null,
      health: () async => {'ready': false},
      installOfficial: (_) async {},
      hostArch: 'x86_64',
    );
    final snap = await officialInstaller.snapshot();
    check(
      snap['available'] == true && snap['method'] == 'official' && snap['arch'] == 'x86_64',
      'official installer reports available without Homebrew',
    );

    final noBottleBrew = File('${temp.path}/brew-nobottle');
    await noBottleBrew.writeAsString('#!/bin/sh\necho "Error: scrcpy: no bottle available!" >&2\nexit 1\n');
    await Process.run('/bin/chmod', ['+x', noBottleBrew.path]);
    final intelBrewInstaller = ScrcpyInstaller(
      findBrew: () async => noBottleBrew.path,
      health: () async => {'ready': false},
    );
    await intelBrewInstaller.start();
    await intelBrewInstaller.task;
    check(
      intelBrewInstaller.status == 'failed' &&
          intelBrewInstaller.error!.contains('Intel'),
      'detects Intel Homebrew no-bottle failure clearly',
    );
  } finally {
    await temp.delete(recursive: true);
  }
}
