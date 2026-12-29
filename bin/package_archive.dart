import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

class PackageEntry {
  final String name;
  final int method, packed, size, offset;
  PackageEntry(this.name, this.method, this.packed, this.size, this.offset);

  Future<int> dataStart(RandomAccessFile f) async {
    await f.setPosition(offset);
    final h = ByteData.sublistView(await f.read(30));
    if (h.getUint32(0, Endian.little) != 0x04034b50 ||
        h.getUint16(8, Endian.little) != method)
      throw FormatException('ZIP 文件头异常');
    return offset +
        30 +
        h.getUint16(26, Endian.little) +
        h.getUint16(28, Endian.little);
  }
}

// The central directory records compressed sizes even when local headers use descriptors.
Future<List<PackageEntry>> packageEntries(File file) async {
  final f = await file.open();
  try {
    final length = await f.length();
    final start = max(0, length - 65557);
    await f.setPosition(start);
    final tail = ByteData.sublistView(await f.read(length - start));
    int e = tail.lengthInBytes - 22;
    while (e >= 0 &&
        (tail.getUint32(e, Endian.little) != 0x06054b50 ||
            e + 22 + tail.getUint16(e + 20, Endian.little) !=
                tail.lengthInBytes)) {
      e--;
    }
    if (e < 0) throw FormatException('缺少 ZIP 目录');
    final bytes = tail.getUint32(e + 12, Endian.little),
        offset = tail.getUint32(e + 16, Endian.little);
    if (bytes > 32 << 20 || offset + bytes > start + e)
      throw FormatException('目录过大或 ZIP64');
    await f.setPosition(offset);
    final raw = await f.read(bytes);
    final d = ByteData.sublistView(raw);
    int u(int i) => d.getUint16(i, Endian.little);
    int w(int i) => d.getUint32(i, Endian.little);
    final list = <PackageEntry>[];
    for (int p = 0; p < bytes;) {
      if (w(p) != 0x02014b50) throw FormatException('ZIP 目录异常');
      final end = p + 46 + u(p + 28);
      final name = utf8.decode(
        Uint8List.sublistView(raw, p + 46, end),
        allowMalformed: true,
      );
      if (!name.endsWith('/'))
        list.add(
          PackageEntry(name, u(p + 10), w(p + 20), w(p + 24), w(p + 42)),
        );
      p = end + u(p + 30) + u(p + 32);
    }
    return list;
  } finally {
    await f.close();
  }
}

int elfAlignment(Uint8List data) {
  final d = ByteData.sublistView(data);
  if (d.getUint32(0) != 0x7f454c46 || ![1, 2].contains(data[4]) || data[5] != 1)
    throw FormatException('无效 ELF');
  final wide = data[4] == 2;
  int half(int p) => d.getUint16(p, Endian.little);
  int word(int p) => d.getUint32(p, Endian.little);
  int addr(int p) => wide ? d.getUint64(p, Endian.little) : word(p);
  final table = addr(28 + (wide ? 4 : 0)),
      step = half(wide ? 54 : 42),
      count = half(wide ? 56 : 44);
  if (step < (wide ? 56 : 32) || count > 1024) throw FormatException('异常段表');
  int? lowest;
  for (int i = 0; i < count; i++) {
    final p = table + i * step;
    if (word(p) != 1) continue;
    final alignment = addr(p + (wide ? 48 : 28));
    if (alignment <= 0 || (alignment & (alignment - 1)) != 0)
      throw FormatException('段对齐值异常');
    if ((addr(p + (wide ? 8 : 4)) - addr(p + (wide ? 16 : 8))) % 16384 != 0)
      return 0;
    lowest = min(lowest ?? alignment, alignment);
  }
  return lowest ?? (throw FormatException('无加载段'));
}

Future<List<Map<String, Object?>>> nativeReport(
  File file,
  List<PackageEntry> entries,
  bool aab,
) async {
  final out = <Map<String, Object?>>[];
  final f = await file.open();
  try {
    for (final entry in entries.where((e) => e.name.endsWith('.so'))) {
      if (out.length >= 512) throw FormatException('原生库数量超过限制');
      final item = <String, Object?>{
        'name': entry.name,
        'zip': aab
            ? '需检查生成的 APK'
            : entry.method == 8
            ? '已压缩，无需直接映射'
            : '未知',
      };
      out.add(item);
      try {
        final start = await entry.dataStart(f);
        if (!aab && entry.method == 0)
          item['zip'] = start % 16384 == 0 ? '已对齐' : '未对齐';
        if (entry.packed == 0 || ![0, 8].contains(entry.method)) continue;
        Stream<List<int>> stream = file.openRead(
          start,
          start + min(entry.packed, 262144),
        );
        if (entry.method == 8)
          stream = stream.transform(ZLibDecoder(raw: true));
        final prefix = BytesBuilder(copy: false);
        await for (final chunk in stream) {
          prefix.add(chunk);
          if (prefix.length >= min(entry.size, 131072)) break;
        }
        item['alignment'] = elfAlignment(prefix.takeBytes());
      } catch (_) {
        item['alignment'] = null;
      }
    }
    return out;
  } finally {
    await f.close();
  }
}
