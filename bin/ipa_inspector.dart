import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package_archive.dart';
import 'uploads.dart';

const maxIpaBytes = 1024 * 1024 * 1024;
const _maxPlistEntryBytes = 4 * 1024 * 1024;
final _appleEpoch = DateTime.utc(2001, 1, 1);

/// Decodes either an Apple binary plist (`bplist00`) or an XML plist.
Object? parsePlistBytes(Uint8List bytes) {
  if (bytes.length >= 8 &&
      String.fromCharCodes(bytes.sublist(0, 8)) == 'bplist00') {
    return _BinaryPlistReader(bytes).readRoot();
  }
  return parseXmlPlist(utf8.decode(bytes, allowMalformed: true));
}

/// Extracts and parses the `<plist>...</plist>` XML block inside a `.mobileprovision` file.
Map<String, Object?> parseMobileProvisionBytes(Uint8List bytes) {
  final text = latin1.decode(bytes, allowInvalid: true);
  final start = text.indexOf('<plist');
  final end = text.lastIndexOf('</plist>');
  if (start < 0 || end < start) {
    throw const FormatException('embedded.mobileprovision 中未找到有效的 plist 段落');
  }
  final xmlBytes = bytes.sublist(start, end + '</plist>'.length);
  final parsed = parseXmlPlist(utf8.decode(xmlBytes, allowMalformed: true));
  if (parsed is! Map) {
    throw const FormatException('mobileprovision 根节点不是字典');
  }
  return parsed.map((k, v) => MapEntry('$k', v));
}

Object? parseXmlPlist(String xml) {
  final start = xml.indexOf('<plist');
  final end = xml.lastIndexOf('</plist>');
  final body = start >= 0 && end > start
      ? xml.substring(xml.indexOf('>', start) + 1, end)
      : xml;
  final reader = _XmlPlistReader(body);
  return reader.readNextValue();
}

class _XmlPlistReader {
  _XmlPlistReader(this.source);
  final String source;
  int pos = 0;

  static final _tagPattern = RegExp(
    r'<\s*(/?)\s*([A-Za-z0-9:_-]+)(?:\s+[^>]*)?(/?)\s*>',
  );

  void _skipNoise() {
    while (pos < source.length) {
      while (pos < source.length && source.codeUnitAt(pos) <= 32) {
        pos++;
      }
      if (source.startsWith('<!--', pos)) {
        final close = source.indexOf('-->', pos + 4);
        pos = close < 0 ? source.length : close + 3;
        continue;
      }
      if (source.startsWith('<?', pos)) {
        final close = source.indexOf('?>', pos + 2);
        pos = close < 0 ? source.length : close + 2;
        continue;
      }
      if (source.startsWith('<!DOCTYPE', pos)) {
        final close = source.indexOf('>', pos + 9);
        pos = close < 0 ? source.length : close + 1;
        continue;
      }
      break;
    }
  }

  String _unescape(String text) => text
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&apos;', "'")
      .replaceAll('&amp;', '&');

  String _readTextUntil(String closeTag) {
    final idx = source.indexOf('</$closeTag>', pos);
    if (idx < 0) throw FormatException('XML plist 缺少闭合标签 </$closeTag>');
    final raw = source.substring(pos, idx);
    pos = idx + closeTag.length + 3;
    return _unescape(raw);
  }

  Object? readNextValue({int depth = 0}) {
    if (depth > 32) throw const FormatException('XML plist 嵌套过深');
    _skipNoise();
    if (pos >= source.length) return null;
    final match = _tagPattern.matchAsPrefix(source, pos);
    if (match == null) return null;
    final isClose = match.group(1) == '/';
    final tag = match.group(2)!;
    final selfClose = match.group(3) == '/';
    if (isClose) return null;
    pos = match.end;

    switch (tag) {
      case 'true':
        if (!selfClose) _readTextUntil('true');
        return true;
      case 'false':
        if (!selfClose) _readTextUntil('false');
        return false;
      case 'string':
      case 'date':
        return selfClose ? '' : _readTextUntil(tag).trim();
      case 'data':
        if (selfClose) return '<data 0 B>';
        final b64 = _readTextUntil('data').replaceAll(RegExp(r'\s+'), '');
        try {
          return '<data ${base64Decode(b64).length} B>';
        } catch (_) {
          return '<data>';
        }
      case 'integer':
        if (selfClose) return 0;
        final text = _readTextUntil('integer').trim();
        return int.tryParse(text) ?? text;
      case 'real':
        if (selfClose) return 0.0;
        final text = _readTextUntil('real').trim();
        return double.tryParse(text) ?? text;
      case 'array':
        if (selfClose) return <Object?>[];
        final list = <Object?>[];
        while (pos < source.length) {
          _skipNoise();
          if (source.startsWith('</array>', pos)) {
            pos += 8;
            break;
          }
          final item = readNextValue(depth: depth + 1);
          if (item == null && !source.startsWith('</array>', pos)) break;
          list.add(item);
        }
        return list;
      case 'dict':
        if (selfClose) return <String, Object?>{};
        final map = <String, Object?>{};
        while (pos < source.length) {
          _skipNoise();
          if (source.startsWith('</dict>', pos)) {
            pos += 7;
            break;
          }
          final keyMatch = _tagPattern.matchAsPrefix(source, pos);
          if (keyMatch == null || keyMatch.group(2) != 'key') break;
          pos = keyMatch.end;
          final key = keyMatch.group(3) == '/' ? '' : _readTextUntil('key');
          map[key] = readNextValue(depth: depth + 1);
        }
        return map;
      default:
        if (!selfClose) _readTextUntil(tag);
        return null;
    }
  }
}

class _BinaryPlistReader {
  _BinaryPlistReader(this.bytes) : data = ByteData.sublistView(bytes);

  final Uint8List bytes;
  final ByteData data;
  late final int _offsetSize;
  late final int _refSize;
  late final int _numObjects;
  late final int _topObject;
  late final int _offsetTableOffset;

  Object? readRoot() {
    if (bytes.length < 40) throw const FormatException('二进制 plist 文件过短');
    final trailer = bytes.length - 32;
    _offsetSize = bytes[trailer + 6];
    _refSize = bytes[trailer + 7];
    _numObjects = data.getUint64(trailer + 8, Endian.big);
    _topObject = data.getUint64(trailer + 16, Endian.big);
    _offsetTableOffset = data.getUint64(trailer + 24, Endian.big);
    if (_offsetSize < 1 ||
        _offsetSize > 8 ||
        _refSize < 1 ||
        _refSize > 8 ||
        _numObjects == 0 ||
        _numObjects > 65536 ||
        _topObject >= _numObjects ||
        _offsetTableOffset + _numObjects * _offsetSize > trailer) {
      throw const FormatException('二进制 plist 尾表异常');
    }
    return _readObject(_topObject, 0);
  }

  int _readUint(int offset, int size) {
    var value = 0;
    for (var i = 0; i < size; i++) {
      value = (value << 8) | bytes[offset + i];
    }
    return value;
  }

  int _objectOffset(int index) {
    if (index < 0 || index >= _numObjects) {
      throw const FormatException('二进制 plist 对象索引越界');
    }
    return _readUint(_offsetTableOffset + index * _offsetSize, _offsetSize);
  }

  ({int length, int nextPos}) _readLength(int info, int pos) {
    if (info != 0x0f) return (length: info, nextPos: pos);
    final marker = bytes[pos];
    if ((marker & 0xf0) != 0x10) {
      throw const FormatException('二进制 plist 长度编码无效');
    }
    final byteCount = 1 << (marker & 0x0f);
    return (
      length: _readUint(pos + 1, byteCount),
      nextPos: pos + 1 + byteCount,
    );
  }

  Object? _readObject(int index, int depth) {
    if (depth > 32) throw const FormatException('二进制 plist 嵌套过深');
    final start = _objectOffset(index);
    if (start >= _offsetTableOffset) {
      throw const FormatException('二进制 plist 对象偏移越界');
    }
    final marker = bytes[start];
    final kind = (marker & 0xf0) >> 4;
    final info = marker & 0x0f;

    switch (kind) {
      case 0x0:
        if (info == 0x08) return false;
        if (info == 0x09) return true;
        return null;
      case 0x1:
        final byteCount = 1 << info;
        if (byteCount == 8) return data.getInt64(start + 1, Endian.big);
        return _readUint(start + 1, byteCount);
      case 0x2:
        final byteCount = 1 << info;
        if (byteCount == 4) return data.getFloat32(start + 1, Endian.big);
        if (byteCount == 8) return data.getFloat64(start + 1, Endian.big);
        return 0.0;
      case 0x3:
        final seconds = data.getFloat64(start + 1, Endian.big);
        return _appleEpoch
            .add(Duration(milliseconds: (seconds * 1000).round()))
            .toIso8601String();
      case 0x4:
        final len = _readLength(info, start + 1);
        return '<data ${len.length} B>';
      case 0x5:
        final len = _readLength(info, start + 1);
        return latin1.decode(
          Uint8List.sublistView(bytes, len.nextPos, len.nextPos + len.length),
        );
      case 0x6:
        final len = _readLength(info, start + 1);
        final units = List<int>.generate(
          len.length,
          (i) => data.getUint16(len.nextPos + i * 2, Endian.big),
        );
        return String.fromCharCodes(units);
      case 0xa:
        final len = _readLength(info, start + 1);
        return List<Object?>.generate(len.length, (i) {
          final ref = _readUint(len.nextPos + i * _refSize, _refSize);
          return _readObject(ref, depth + 1);
        });
      case 0xd:
        final len = _readLength(info, start + 1);
        final map = <String, Object?>{};
        final valStart = len.nextPos + len.length * _refSize;
        for (var i = 0; i < len.length; i++) {
          final keyRef = _readUint(len.nextPos + i * _refSize, _refSize);
          final valRef = _readUint(valStart + i * _refSize, _refSize);
          map['${_readObject(keyRef, depth + 1)}'] =
              _readObject(valRef, depth + 1);
        }
        return map;
      default:
        return null;
    }
  }
}

Future<Uint8List> _readZipEntryBytes(
  File file,
  RandomAccessFile raf,
  PackageEntry entry,
) async {
  if (entry.size > _maxPlistEntryBytes || entry.packed > _maxPlistEntryBytes) {
    throw FormatException('${entry.name} 超过读取大小上限');
  }
  final start = await entry.dataStart(raf);
  if (entry.method == 0) {
    await raf.setPosition(start);
    return await raf.read(entry.size);
  }
  if (entry.method == 8) {
    final builder = BytesBuilder(copy: false);
    await for (final chunk in file
        .openRead(start, start + entry.packed)
        .transform(ZLibDecoder(raw: true))) {
      builder.add(chunk);
      if (builder.length > _maxPlistEntryBytes) {
        throw FormatException('${entry.name} 解压体积超限');
      }
    }
    return builder.takeBytes();
  }
  throw FormatException('不支持的 ZIP 压缩方式 ${entry.method}');
}

String _classifyIpaEntry(String name, String? executableName) {
  final lower = name.toLowerCase();
  if (lower.contains('/plugins/') || lower.contains('/watch/')) {
    return '扩展与插件 (PlugIns)';
  }
  if (lower.contains('/frameworks/') ||
      lower.endsWith('.dylib') ||
      lower.endsWith('.framework') ||
      (executableName != null && name.endsWith('/$executableName'))) {
    return '可执行文件与 Frameworks';
  }
  if (lower.contains('.lproj/')) return '多语言 (.lproj)';
  if (lower.endsWith('assets.car') ||
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.webp') ||
      lower.endsWith('.svg') ||
      lower.endsWith('.nib') ||
      lower.endsWith('.storyboardc')) {
    return '资源与图片';
  }
  if (lower.endsWith('.ttf') ||
      lower.endsWith('.otf') ||
      lower.endsWith('.mp4') ||
      lower.endsWith('.mp3') ||
      lower.endsWith('.wav') ||
      lower.endsWith('.m4a') ||
      lower.endsWith('.json')) {
    return '媒体、字体与数据';
  }
  return '其他文件';
}

Map<String, Object?> _summarizeIpaSizes(
  int fileBytes,
  List<PackageEntry> entries,
  String? executableName,
) {
  Map<String, Object?> build(int Function(PackageEntry) pick) {
    final groups = <String, int>{};
    var total = 0;
    for (final e in entries) {
      final bytes = max(0, pick(e));
      total += bytes;
      final group = _classifyIpaEntry(e.name, executableName);
      groups[group] = (groups[group] ?? 0) + bytes;
    }
    final sortedGroups = groups.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));
    final largest = entries.toList()
      ..sort((a, b) => pick(b).compareTo(pick(a)));
    return {
      'total': total,
      'groups': {for (final g in sortedGroups) g.key: g.value},
      'largest': largest
          .take(10)
          .map((e) => {'name': e.name, 'bytes': pick(e)})
          .toList(),
    };
  }

  return {
    'file': fileBytes,
    'packed': build((e) => e.packed),
    'size': build((e) => e.size),
  };
}

/// Offline inspection of an iOS `.ipa` archive (Info.plist, mobileprovision, permissions, sizes).
Future<Map<String, Object?>> inspectIpaFile(
  File file, {
  DateTime? now,
}) async {
  final currentNow = (now ?? DateTime.now()).toUtc();
  final entries = await packageEntries(file);
  final warnings = <String>[];

  final infoEntry = entries.cast<PackageEntry?>().firstWhere(
    (e) =>
        e != null &&
        RegExp(r'^Payload/[^/]+\.app/Info\.plist$').hasMatch(e.name),
    orElse: () => null,
  );
  if (infoEntry == null) {
    throw const FormatException('未在 IPA 中找到 Payload/*.app/Info.plist');
  }
  final appDirPrefix =
      infoEntry.name.substring(0, infoEntry.name.length - 'Info.plist'.length);
  final provisionEntry = entries.cast<PackageEntry?>().firstWhere(
    (e) => e != null && e.name == '${appDirPrefix}embedded.mobileprovision',
    orElse: () => null,
  );

  final raf = await file.open();
  late final Map<String, Object?> info;
  Map<String, Object?>? provision;
  try {
    final parsedInfo =
        parsePlistBytes(await _readZipEntryBytes(file, raf, infoEntry));
    if (parsedInfo is! Map) {
      throw const FormatException('Info.plist 根节点不是字典');
    }
    info = parsedInfo.map((k, v) => MapEntry('$k', v));

    if (provisionEntry != null) {
      try {
        provision = parseMobileProvisionBytes(
          await _readZipEntryBytes(file, raf, provisionEntry),
        );
      } catch (error) {
        warnings.add('描述文件解析失败：$error');
      }
    } else {
      warnings.add('未包含 embedded.mobileprovision（可能是未签名包或模拟器导出包）');
    }
  } finally {
    await raf.close();
  }

  final executableName = info['CFBundleExecutable'] as String?;
  final families = <String>[];
  final rawFamilies = info['UIDeviceFamily'];
  if (rawFamilies is List) {
    for (final f in rawFamilies) {
      if ('$f' == '1') families.add('iPhone');
      if ('$f' == '2') families.add('iPad');
      if ('$f' == '3') families.add('Apple TV');
      if ('$f' == '4') families.add('Apple Watch');
      if ('$f' == '7') families.add('Apple Vision');
    }
  }

  final privacyPermissions = <Map<String, String>>[];
  for (final entry in info.entries) {
    if (entry.key.startsWith('NS') && entry.key.endsWith('UsageDescription')) {
      privacyPermissions.add({
        'key': entry.key,
        'description': '${entry.value ?? ''}',
      });
    }
  }
  privacyPermissions.sort((a, b) => a['key']!.compareTo(b['key']!));

  final urlSchemes = <String>[];
  if (info['CFBundleURLTypes'] is List) {
    for (final item in info['CFBundleURLTypes'] as List) {
      if (item is Map && item['CFBundleURLSchemes'] is List) {
        for (final scheme in item['CFBundleURLSchemes'] as List) {
          urlSchemes.add('$scheme');
        }
      }
    }
  }

  final ats = info['NSAppTransportSecurity'];
  final allowsArbitraryLoads =
      ats is Map && ats['NSAllowsArbitraryLoads'] == true;

  Map<String, Object?>? provisionReport;
  if (provision != null) {
    final entitlements = provision['Entitlements'] is Map
        ? (provision['Entitlements'] as Map)
            .map((k, v) => MapEntry('$k', v))
        : <String, Object?>{};
    final devices = provision['ProvisionedDevices'] is List
        ? (provision['ProvisionedDevices'] as List).map((e) => '$e').toList()
        : <String>[];
    final provisionsAll = provision['ProvisionsAllDevices'] == true;
    final getTaskAllow = entitlements['get-task-allow'] == true;
    final distributionType = provisionsAll
        ? 'Enterprise（企业分发）'
        : getTaskAllow
            ? 'Development（开发调试）'
            : devices.isNotEmpty
                ? 'Ad Hoc（测试分发）'
                : 'App Store / TestFlight';

    final expRaw = '${provision['ExpirationDate'] ?? ''}';
    final expDate = DateTime.tryParse(expRaw)?.toUtc();
    final daysRemaining =
        expDate != null ? expDate.difference(currentNow).inDays : null;
    final expired = expDate != null && expDate.isBefore(currentNow);
    final teamIds = provision['TeamIdentifier'] is List
        ? (provision['TeamIdentifier'] as List).map((e) => '$e').join(', ')
        : '${provision['TeamIdentifier'] ?? ''}';

    final entitlementSummary = <String, String>{};
    for (final key in [
      'application-identifier',
      'aps-environment',
      'get-task-allow',
      'com.apple.developer.associated-domains',
      'com.apple.developer.applesignin',
      'beta-reports-active',
    ]) {
      if (entitlements.containsKey(key)) {
        final v = entitlements[key];
        entitlementSummary[key] = v is List ? v.join(', ') : '$v';
      }
    }

    provisionReport = {
      'name': '${provision['Name'] ?? ''}',
      'teamName': '${provision['TeamName'] ?? ''}',
      'teamId': teamIds,
      'appIdName': '${provision['AppIDName'] ?? ''}',
      'applicationIdentifier': '${entitlements['application-identifier'] ?? ''}',
      'creationDate': '${provision['CreationDate'] ?? ''}',
      'expirationDate': expRaw,
      'daysRemaining': daysRemaining,
      'expired': expired,
      'distributionType': distributionType,
      'deviceCount': devices.length,
      'devices': devices,
      'entitlements': entitlementSummary,
    };
  }

  return {
    'warnings': warnings,
    'app': {
      'bundleId': '${info['CFBundleIdentifier'] ?? ''}',
      'displayName':
          '${info['CFBundleDisplayName'] ?? info['CFBundleName'] ?? ''}',
      'version': '${info['CFBundleShortVersionString'] ?? ''}',
      'build': '${info['CFBundleVersion'] ?? ''}',
      'minOsVersion': '${info['MinimumOSVersion'] ?? ''}',
      'sdkName': '${info['DTSDKName'] ?? ''}',
      'executable': executableName ?? '',
      'deviceFamilies': families,
      'urlSchemes': urlSchemes,
      'allowsArbitraryLoads': allowsArbitraryLoads,
    },
    'privacyPermissions': privacyPermissions,
    'provision': provisionReport,
    'sizes': _summarizeIpaSizes(await file.length(), entries, executableName),
  };
}

Future<Map<String, Object?>> inspectIpaUpload(HttpRequest request) async {
  final name = Uri.decodeComponent(request.headers.value('x-file-name') ?? '');
  if (!name.toLowerCase().endsWith('.ipa')) {
    throw ArgumentError('请选择 .ipa 文件');
  }
  final upload = await receiveUpload(
    request,
    'ipa',
    contentLength: request.contentLength,
    extension: '.ipa',
    maxBytes: maxIpaBytes,
  );
  return upload.use((file) async {
    final result = await inspectIpaFile(file);
    result['filename'] = name;
    return result;
  });
}
