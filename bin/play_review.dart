import 'package_archive.dart';

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'android_artifacts.dart';
import 'uploads.dart';

bool _busy = false;
Future<Map<String, Object?>> reviewUpload(HttpRequest request) async {
  final name = Uri.decodeComponent(request.headers.value('x-file-name') ?? '')
      .toLowerCase();
  if (!name.endsWith('.apk') && !name.endsWith('.aab'))
    throw ArgumentError('请选择 APK 或 AAB');
  if (_busy) throw StateError('已有分析任务，请稍后重试');
  final aab = name.endsWith('.aab');
  _busy = true;
  Directory? dir;
  try {
    dir = await Directory.systemTemp.createTemp('play-review-');
    final file = File('${dir.path}/source.${aab ? 'aab' : 'apk'}');
    final size =
        int.tryParse(request.headers.value('x-idsig-size') ?? '0') ?? -1;
    if (size < 0 || size > 16 << 20 || (aab && size > 0))
      throw ArgumentError('仅 APK 支持最多 16 MiB 的 idsig');
    final sidecar = size == 0 ? null : File('${file.path}.idsig');
    await writeUpload(
      sidecar == null ? request : splitUpload(request, sidecar, size),
      file,
      contentLength: request.contentLength < 0
          ? -1
          : request.contentLength - size,
    );
    return await reviewPackage(file, aab, sidecar: sidecar);
  } finally {
    _busy = false;
    if (dir != null) await dir.delete(recursive: true);
  }
}

// Read selected entries only. Never extract archive paths to disk.
Future<Uint8List> _read(String unzip, List<String> args, int limit) async {
  final process = await Process.start(unzip, args);
  final timer = Timer(
    const Duration(seconds: 30),
    () => process.kill(ProcessSignal.sigkill),
  );
  final errors = process.stderr.drain<void>();
  final bytes = BytesBuilder(copy: false);
  try {
    await for (final block in process.stdout) {
      if (bytes.length + block.length > limit)
        throw FormatException('超过分析大小上限');
      bytes.add(block);
    }
    if (await process.exitCode != 0) throw FormatException('压缩包损坏或条目不可读');
    return bytes.takeBytes();
  } finally {
    timer.cancel();
    process.kill();
    await errors;
  }
}

Map<String, Object?> reviewManifest(String text, bool aab) {
  String? attr(String node, String key) => RegExp(
    '(?:^|[:\\s])' + key + r'(?:\(0x[0-9a-fA-F]+\))?="?([^"\s/>]+)',
    multiLine: true,
  ).firstMatch(node)?[1];
  final nodes = aab
      ? RegExp(r'<[\w-]+\b[^>]*>').allMatches(text).map((m) => m[0]!)
      : text.split(RegExp(r'\s*E: '));
  String? target, pkg;
  final versions = <String>{};
  final permissions = <Map<String, String>>[];
  Map<String, String?>? application;
  bool billing = false;
  for (final node in nodes) {
    final tag = RegExp(r'^<?([\w-]+)').firstMatch(node)?[1];
    if (tag == 'uses-permission' ||
        tag == 'uses-permission-sdk-23' ||
        tag == 'uses-permission-sdk-m') {
      final p = permissionReview(
        attr(node, 'name'),
        attr(node, 'maxSdkVersion'),
      );
      if (p != null) permissions.add(p);
    }
    if (tag == 'application')
      application = {
        for (final key in [
          'debuggable',
          'allowBackup',
          'usesCleartextTraffic',
          'networkSecurityConfig',
          'fullBackupContent',
          'dataExtractionRules',
        ])
          key: attr(node, key),
      };
    if (tag == 'manifest') pkg = attr(node, 'package');
    if (tag == 'uses-sdk') target = attr(node, 'targetSdkVersion');
    if (tag == 'uses-permission' &&
        attr(node, 'name') == 'com.android.vending.BILLING')
      billing = true;
    if (tag == 'meta-data' &&
        attr(node, 'name') == 'com.google.android.play.billingclient.version') {
      final value = attr(node, 'value');
      if (value != null) versions.add(value);
    }
  }
  return {
    'package': pkg,
    'target': target,
    'billing': versions.toList(),
    'permission': billing,
    'permissions': permissions,
    if (application != null) 'manifest': manifestReview(application, target),
  };
}

Map<String, Object?> reviewR8(Map data) {
  final stats = data['stats'];
  final options = data['options'];
  double? score(String key) {
    final n = stats is Map ? stats[key] : null;
    return n is num && n >= 0 && n <= 100 ? 100.0 - n : null;
  }

  return {
    'version': data['version'],
    'mode': switch (options is Map
        ? options['isProGuardCompatibilityModeEnabled']
        : null) {
      true => '兼容模式',
      false => '完整模式',
      _ => null,
    },
    'obfuscation': score('noObfuscationPercentage'),
    'optimization': score('noOptimizationPercentage'),
    'shrinking': score('noShrinkingPercentage'),
  };
}

// Count defined classes, not referenced types. This heuristic is separate from R8 stats.
(int, int) reviewDex(Uint8List bytes, {SdkInventory? inventory}) {
  final view = ByteData.sublistView(bytes);
  int word(int i) => view.getUint32(i, Endian.little);
  if (bytes.length < 112 ||
      word(0) != 0x0a786564 ||
      word(32) != bytes.length ||
      word(36) != 112)
    throw FormatException('不支持该 DEX 格式');
  final count = word(96),
      defs = word(100),
      types = word(68),
      strings = word(60);
  if (count > 65536 || defs + 32 * count > bytes.length)
    throw FormatException('DEX 类表异常');
  int short = 0;
  final pattern = RegExp(r'^[a-zA-Z]{1,2}$');
  for (int i = 0; i < count; i++) {
    final type = word(defs + i * 32);
    if (type >= word(64)) throw FormatException('DEX 类型索引无效');
    final index = word(types + 4 * type);
    if (index >= word(56)) throw FormatException('DEX 字符串索引无效');
    var p = word(strings + 4 * index);
    final start = p;
    while (bytes[p++] >= 128) {
      if (p - start >= 5) throw FormatException('DEX 字符串异常');
    }
    final from = p;
    while (bytes[p] != 0) {
      if (++p - from > 4096) throw FormatException('DEX 类名异常');
    }
    final name = String.fromCharCodes(bytes, from, p);
    inventory?.inspectClass(name);
    if (!name.startsWith('L') || !name.endsWith(';'))
      throw FormatException('DEX 描述符异常');
    final simple = name
        .substring(1, name.length - 1)
        .split('/')
        .last
        .split(r'$')
        .last;
    if (pattern.hasMatch(simple)) short++;
  }
  return (count, short);
}

Map<String, int> reviewMapping(String mapping) {
  final entry = RegExp(r'^([^#\s]+) -> (\S+):$');
  int mapped = 0, renamed = 0;
  for (final line in const LineSplitter().convert(mapping)) {
    final match = entry.firstMatch(line);
    if (match == null) continue;
    mapped++;
    if (match[1] != match[2]) renamed++;
  }
  return {'mapped': mapped, 'renamed': renamed};
}

Future<Map<String, Object?>> reviewPackage(
  File file,
  bool aab, {
  File? sidecar,
}) async {
  final unzip = await artifactExecutable('unzip');
  if (unzip == null) throw StateError('需要 unzip');
  final lines = utf8.decode(
    await _read(unzip, ['-l', file.path], 16 << 20),
    allowMalformed: true,
  );
  final dexPattern = aab
      ? RegExp(r'^[\w.-]+/dex/classes\d*\.dex$')
      : RegExp(r'^classes\d*\.dex$');
  const mapping =
      'BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map';
  bool hasMap = false;
  const meta = 'BUNDLE-METADATA/com.android.tools/r8.json';
  final dex = <String, int>{};
  bool hasMeta = false, hasManifest = false;
  for (final line in const LineSplitter().convert(lines)) {
    final entry = RegExp(r'^\s*(\d+)\s+\S+\s+\S+\s+(\S+)$').firstMatch(line);
    if (entry == null) continue;
    final path = entry[2]!;
    if (path ==
        (aab ? 'base/manifest/AndroidManifest.xml' : 'AndroidManifest.xml'))
      hasManifest = true;
    if (path == mapping) hasMap = true;
    if (path == meta) hasMeta = true;
    if (dexPattern.hasMatch(path)) {
      if (dex.containsKey(path)) throw FormatException('DEX 条目重复');
      dex[path] = int.parse(entry[1]!);
    }
  }
  if (!hasManifest) throw FormatException('找不到对应格式的 AndroidManifest.xml');
  final warnings = <String>[];
  List<PackageEntry>? entries;
  try {
    entries = await packageEntries(file);
  } catch (_) {
    warnings.add('ZIP 目录无法分析');
  }
  final size = dex.values.fold<int>(0, (a, b) => a + b);
  final result = <String, Object?>{
    'dexBytes': size,
    'dexCount': dex.length,
    'warnings': warnings,
  };
  try {
    final manifest = aab
        ? await runBundletool([
            'dump',
            'manifest',
            '--bundle=${file.path}',
            '--module=base',
          ])
        : await artifactRun(await androidBuildTool('aapt2'), [
            'dump',
            'xmltree',
            file.path,
            '--file',
            'AndroidManifest.xml',
          ]);
    if (manifest.exitCode != 0) throw FormatException('清单解析失败，请检查文件和工具版本');
    result.addAll(reviewManifest(manifest.stdout.toString(), aab));
  } catch (e) {
    warnings.add('清单读取失败：$e');
  }
  if (aab && hasMap) {
    try {
      final bytes = await _read(unzip, ['-p', file.path, mapping], 64 << 20);
      result.addAll(reviewMapping(utf8.decode(bytes)));
    } catch (_) {
      warnings.add('映射表过大或不可读，无法统计类改名比例');
    }
  }
  if (aab && hasMeta) {
    try {
      result['r8'] = reviewR8(
        jsonDecode(
          utf8.decode(await _read(unzip, ['-p', file.path, meta], 2 << 20)),
        ) as Map,
      );
    } catch (_) {
      warnings.add('r8.json 无法解析');
    }
  }
  final inventory = SdkInventory();
  if (entries != null) {
    for (final e
        in entries.where((e) => inventory.component(e.name) != null).take(64)) {
      try {
        inventory.properties(
          e.name,
          utf8.decode(await _read(unzip, ['-p', file.path, e.name], 65536)),
        );
      } catch (_) {
        warnings.add('版本文件不可读：' + e.name);
      }
    }
  }
  if (dex.isNotEmpty) {
    try {
      if (dex.length > 128 || size > 512 << 20)
        throw FormatException('DEX 总量超出估算限制');
      int total = 0, short = 0;
      for (final entry in dex.entries) {
        final bytes = await _read(unzip, [
          '-p',
          file.path,
          entry.key,
        ], 96 << 20);
        if (bytes.length != entry.value) throw FormatException('DEX 长度不匹配');
        final counts = reviewDex(bytes, inventory: inventory);
        inventory.inspectDex(bytes);
        total += counts.$1;
        short += counts.$2;
      }
      result.addAll({'classes': total, 'short': short});
    } catch (_) {
      warnings.add('部分 DEX 不支持或过大，已跳过短类名统计');
    }
  }
  if (entries != null) {
    try {
      result["native"] = await nativeReport(file, entries, aab);
    } catch (_) {
      warnings.add("原生库检查不完整");
    }
  }
  result['signing'] = await signingReport(file, aab, sidecar);
  result['sdks'] = inventory.report;
  if (entries != null)
    result['sizes'] = packageSizes(entries, await file.length());
  return result;
}

final _permissionRules = <String, (String, String)>{
  'ACCESS_BACKGROUND_LOCATION': ('后台定位', '确认核心场景确需后台访问，准备显著披露和权限声明'),
  'ACCESS_FINE_LOCATION': ('精确定位', '优先使用大致位置，仅在核心功能需要时请求精确位置'),
  'ACCESS_COARSE_LOCATION': ('大致定位', '使用时申请，并核对数据安全表'),
  'READ_MEDIA_IMAGES': ('照片', '仅偶尔选取图片时优先使用系统照片选择器；广泛访问需说明核心用途'),
  'READ_MEDIA_VIDEO': ('视频', '广泛访问需核实核心用途，优先使用系统照片选择器'),
  'READ_MEDIA_VISUAL_USER_SELECTED': ('选定媒体', '兼容用户仅授权部分照片和视频的情况'),
  'READ_MEDIA_AUDIO': ('音频', '只读取必要音频，按需请求'),
  'POST_NOTIFICATIONS': ('通知', 'Android 13 起处理通知授权与拒绝场景'),
  'MANAGE_EXTERNAL_STORAGE': ('所有文件访问', '受限权限，核对准入用途与 Play 声明，优先使用系统文件选择器'),
  'READ_EXTERNAL_STORAGE': ('共享存储', '核对旧版兼容范围，按目标 API 迁移至媒体权限或选择器'),
  'WRITE_EXTERNAL_STORAGE': ('存储写入', '核对分区存储兼容性，移除无效声明'),
  'CAMERA': ('相机', '仅在使用拍摄功能时请求'),
  'RECORD_AUDIO': ('麦克风', '录制前说明用途并检查后台录音限制'),
  'READ_CONTACTS': ('通讯录', '限制读取范围并核对数据安全披露'),
  'QUERY_ALL_PACKAGES': ('应用列表', '受限权限，优先声明具体 queries'),
  'REQUEST_INSTALL_PACKAGES': ('安装应用', '核对允许的核心用途与 Play 权限声明'),
  'READ_PHONE_STATE': ('电话状态', '确认确需电话状态并核对标识符访问限制'),
  for (final key in [
    'READ_SMS',
    'SEND_SMS',
    'RECEIVE_SMS',
    'READ_CALL_LOG',
    'WRITE_CALL_LOG',
  ])
    key: ('短信或通话记录', '受限权限，核对默认处理程序资格或允许的例外'),
};
Map<String, String>? permissionReview(String? name, String? max) {
  if (name == null || !name.startsWith('android.permission.')) return null;
  final rule = _permissionRules[name.substring('android.permission.'.length)];
  if (rule == null) return null;
  return {
    'name': name,
    'category': rule.$1,
    'advice': rule.$2,
    if (max != null) 'max': max,
  };
}

class SdkInventory {
  static const prefixes = {
    'Lcom/google/firebase/analytics/': 'Firebase Analytics',
    'Lcom/google/firebase/crashlytics/': 'Firebase Crashlytics',
    'Lcom/google/firebase/messaging/': 'Firebase Messaging',
    'Lcom/google/firebase/': 'Firebase',
    'Lcom/google/android/gms/ads/': 'AdMob',
    'Lcom/facebook/appevents/': 'Facebook',
    'Lcom/facebook/FacebookSdk;': 'Facebook',
    'Lcom/adjust/sdk/': 'Adjust',
    'Lcom/appsflyer/': 'AppsFlyer',
    'Lcom/android/billingclient/': 'Play Billing',
  };
  static const artifacts = {
    'firebase-common': 'Firebase',
    'firebase-analytics': 'Firebase Analytics',
    'firebase-crashlytics': 'Firebase Crashlytics',
    'firebase-messaging': 'Firebase Messaging',
    'play-services-ads': 'AdMob',
    'play-services-ads-lite': 'AdMob Lite',
    'facebook-core': 'Facebook',
    'facebook-android-sdk': 'Facebook Android',
    'adjust-android': 'Adjust',
    'af-android-sdk': 'AppsFlyer',
    'billing': 'Play Billing',
  };
  final _sources = <String, Set<String>>{}, _versions = <String, Set<String>>{};
  void add(String name, String source, [String? version]) {
    (_sources[name] ??= {}).add(source);
    if (version != null &&
        RegExp(r'^\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?$').hasMatch(version))
      (_versions[name] ??= {}).add(version);
  }

  void inspectClass(String descriptor) {
    for (final prefix in prefixes.entries) {
      if (descriptor.startsWith(prefix.key)) {
        add(
          prefix.value,
          'DEX · ' + prefix.key.substring(1).replaceAll('/', '.'),
        );
        break;
      }
    }
  }

  void inspectDex(Uint8List bytes) {
    if (!_sources.containsKey('Adjust') && !_sources.containsKey('Facebook'))
      return;
    final text = latin1.decode(bytes);
    if (_sources.containsKey('Facebook')) {
      final version = RegExp(r'FBAndroidSDK[./](\d+\.\d+\.\d+)\x00')
          .firstMatch(text)?[1];
      if (version != null) add('Facebook', 'DEX · FBAndroidSDK', version);
    }
    for (final m in RegExp(
      r'\x00android([0-9]+\.[0-9]+\.[0-9]+)\x00',
    ).allMatches(text)) {
      if (_sources.containsKey('Adjust'))
        add('Adjust', 'DEX · Adjust 客户端标识', m[1]);
    }
  }

  String? component(String path) {
    final match = RegExp(
      r'^(?:[\w.-]+/root/)?(?:META-INF/maven/[\w.-]+/([\w.-]+)/pom|([\w.-]+))\.properties$',
    ).firstMatch(path);
    return match == null ? null : artifacts[match[1] ?? match[2]];
  }

  void properties(String path, String value) {
    final sdk = component(path);
    if (sdk != null)
      add(
        sdk,
        path,
        RegExp(
          r'^\s*version\s*[:=]\s*(\S+)',
          multiLine: true,
        ).firstMatch(value)?[1],
      );
  }

  List<Map<String, String>> get report => [
    for (final e in _sources.entries)
      {
        'name': e.key,
        'version': _versions[e.key]?.join(' / ') ?? '',
        'source': e.value.join(' · '),
      },
  ];
}

Map<String, Object> packageSizes(List<PackageEntry> entries, int fileSize) {
  String category(String name) {
    final path = name.toLowerCase();
    if (RegExp(r'\.(webp|jpe?g|png|gif|bmp|avif|heic|svg)$').hasMatch(path))
      return '图片';
    if (path.endsWith('.so')) return '原生库 SO';
    if (path.endsWith('.dex')) return 'DEX';
    if (RegExp(r'(^|/)(res/|assets/|resources\.(arsc|pb)$)').hasMatch(path))
      return '其他资源';
    return '其他文件';
  }

  Map<String, Object> group(bool packed) {
    final groups = {'图片': 0, '原生库 SO': 0, 'DEX': 0, '其他资源': 0, '其他文件': 0};
    int bytes(PackageEntry e) => packed ? e.packed : e.size;
    final ordered = entries.toList()
      ..sort((a, b) => bytes(b).compareTo(bytes(a)));
    for (final e in entries)
      groups.update(category(e.name), (count) => count + bytes(e));
    final sum = groups.values.fold<int>(0, (a, b) => a + b);
    if (packed && fileSize >= sum) groups['封装开销'] = fileSize - sum;
    return {
      'groups': groups,
      'total': packed && fileSize >= sum ? fileSize : sum,
      'largest': [
        for (final e in ordered.take(10)) {'name': e.name, 'bytes': bytes(e)},
      ],
    };
  }

  return {'file': fileSize, 'packed': group(true), 'size': group(false)};
}

// Only signer certificates count. Exclude public-key and source-stamp digests.
Map<String, String> facebookKeyHashes(ProcessResult verification) {
  if (verification.exitCode != 0) return {};
  final pattern = RegExp(
    r'^Signer #(\d+) certificate SHA-1 digest: ([a-fA-F0-9]{40})[ \t]*\r?$',
    multiLine: true,
  );
  return {
    for (final match in pattern.allMatches(verification.stdout.toString()))
      match[1]!: base64Encode([
        for (var i = 0; i < 40; i += 2)
          int.parse(match[2]!.substring(i, i + 2), radix: 16),
      ]),
  };
}

Map<String, String> apkSchemes(String output, bool sidecar) {
  final schemes = {
    for (final version in ['1', '2', '3', '3.1', '4']) 'V$version': '未验证',
  };
  for (final m in RegExp(
    r'Verified using v(\d+(?:\.\d+)?) scheme [^\n]*: (true|false)',
  ).allMatches(output)) {
    schemes['V' + m[1]!] = m[2] == 'true' ? '验证通过' : '未通过或未使用';
  }
  if (!sidecar) schemes['V4'] = '未提供 .idsig';
  return schemes;
}

Future<Map<String, Object>> signingReport(
  File file,
  bool aab,
  File? sidecar,
) async {
  final certs = <Map<String, String>>[];
  final report = <String, Object>{'certificates': certs};
  Future<void> readCert(List<String> args) async {
    final tool = await artifactExecutable('keytool');
    if (tool == null) throw StateError('找不到 JDK keytool');
    final r = await artifactRun(tool, [
      '-J-Duser.language=en',
      '-J-Duser.country=US',
      '-J-Duser.timezone=UTC',
      '-printcert',
      ...args,
    ]);
    if (r.exitCode != 0) throw StateError('无法读取证书');
    for (final block in r.stdout.toString().split(
      RegExp(r'(?=^Owner: )', multiLine: true),
    )) {
      if (!block.startsWith('Owner: ')) continue;
      String field(String label) =>
          RegExp(
            '^\\s*' + label + r':\s*(.+)$',
            multiLine: true,
          ).firstMatch(block)?[1]?.trim() ??
          '未知';
      certs.add({
        '主体': field('Owner'),
        '有效期': field('Valid from'),
        'SHA-1': field('SHA1'),
        'SHA-256': field('SHA256'),
      });
    }
  }

  try {
    if (aab) {
      await readCert(['-jarfile', file.path]);
      report['status'] = certs.isEmpty
          ? '未读取到 JAR 签名'
          : 'AAB 上传证书 · APK V1–V4 不适用';
    } else {
      final tool = await androidBuildTool('apksigner');
      final result = await artifactRun(tool, [
        'verify',
        '--verbose',
        '--print-certs',
        '--print-certs-pem',
        if (sidecar != null) ...['--v4-signature-file', sidecar.path],
        file.path,
      ]);
      final output = result.stdout.toString();
      report['facebookKeyHashes'] = facebookKeyHashes(result);
      report['schemes'] = apkSchemes(output, sidecar != null);
      report['status'] = result.exitCode == 0
          ? 'APK 验签通过'
          : '验签失败或工具不支持，请核对签名文件和 Build-Tools 版本';
      final temp = await Directory.systemTemp.createTemp('review-cert-');
      try {
        for (final m in RegExp(
          r'-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----',
        ).allMatches(output).take(8)) {
          final pem = File('${temp.path}/cert.pem');
          await pem.writeAsString(m[0]!);
          await readCert(['-file', pem.path]);
        }
      } finally {
        await temp.delete(recursive: true);
      }
    }
  } catch (e) {
    report['status'] = '${report["status"] ?? "签名未验证"} · $e';
  }
  return report;
}

Stream<List<int>> splitUpload(
  HttpRequest request,
  File sidecar,
  int remaining,
) async* {
  final sink = sidecar.openWrite();
  try {
    await for (final bytes in request) {
      final n = remaining < bytes.length ? remaining : bytes.length;
      if (n > 0) {
        sink.add(bytes.sublist(0, n));
        remaining -= n;
      }
      if (n < bytes.length) yield bytes.sublist(n);
    }
    if (remaining != 0) throw ArgumentError('签名文件不完整');
  } finally {
    await sink.close();
  }
}

List<Map<String, Object>> manifestReview(
  Map<String, String?> attrs,
  String? target,
) {
  final sdk = int.tryParse(target ?? '');
  final rows = <Map<String, Object>>[];
  void flag(String key, bool? fallback, String note, {bool override = false}) {
    final raw = attrs[key];
    final value = switch (raw?.toLowerCase()) {
      null => fallback,
      'true' || '0xffffffff' || '1' => true,
      'false' || '0x0' || '0' => false,
      _ => null,
    };
    rows.add({
      'key': key,
      'value': raw ?? (value == null ? '未声明' : '默认 $value'),
      'review': override || value != false,
      'note': override
          ? 'Android 7.0+ 由 networkSecurityConfig 控制，请检查域名和基础规则'
          : value == null
          ? '请解析资源或核对目标 API'
          : value
          ? note
          : '已关闭',
    });
  }

  flag('debuggable', false, '发布构建建议关闭调试');
  flag('allowBackup', true, '检查备份排除规则，避免敏感数据随备份或设备迁移传输');
  flag(
    'usesCleartextTraffic',
    sdk == null ? null : sdk < 28,
    '建议使用 HTTPS 并限制明文流量',
    override: attrs['networkSecurityConfig'] != null,
  );
  for (final key in [
    'networkSecurityConfig',
    'fullBackupContent',
    'dataExtractionRules',
  ]) {
    final ref = attrs[key];
    if (ref != null)
      rows.add({
        'key': key,
        'value': ref,
        'review': true,
        'note': key == 'networkSecurityConfig' ? '检查明文例外及信任配置' : '核对备份和设备迁移范围',
      });
  }
  return rows;
}
