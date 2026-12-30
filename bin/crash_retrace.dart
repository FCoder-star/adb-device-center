import 'dart:math';

class DropboxEntry {
  const DropboxEntry({
    required this.timestamp,
    required this.tag,
    required this.type,
    required this.packageName,
    required this.version,
    required this.summary,
    required this.trace,
    required this.truncated,
  });

  final String timestamp;
  final String tag;
  final String type;
  final String packageName;
  final String version;
  final String summary;
  final String trace;
  final bool truncated;

  Map<String, Object?> toJson() => {
    'timestamp': timestamp,
    'tag': tag,
    'type': type,
    'packageName': packageName,
    'version': version,
    'summary': summary,
    'trace': trace,
    'truncated': truncated,
  };
}

/// Parses `adb shell dumpsys dropbox --print <tag>` text output into structured entries.
List<DropboxEntry> parseDropboxOutput(
  String raw, {
  required String defaultTag,
  String? packageFilter,
  int maxEntries = 30,
  int maxTraceChars = 48000,
}) {
  final headerPattern = RegExp(
    r'^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+([a-zA-Z0-9_]+)\s+\([^)]*\)\s*$',
  );
  final lines = raw.replaceAll('\r\n', '\n').split('\n');
  final chunks = <({String timestamp, String tag, List<String> body})>[];
  ({String timestamp, String tag, List<String> body})? current;

  for (final line in lines) {
    final match = headerPattern.firstMatch(line.trim());
    if (match != null) {
      current = (
        timestamp: match.group(1)!,
        tag: match.group(2)!,
        body: <String>[],
      );
      chunks.add(current);
      continue;
    }
    if (current != null) {
      if (current.body.isEmpty && RegExp(r'^={10,}$').hasMatch(line.trim())) {
        continue;
      }
      current.body.add(line);
    }
  }

  final normalizedFilter = packageFilter?.trim().toLowerCase() ?? '';
  final entries = <DropboxEntry>[];
  for (final chunk in chunks.reversed) {
    final fullText = chunk.body.join('\n').trim();
    if (fullText.isEmpty) continue;
    final processMatch =
        RegExp(r'^Process:\s*([^\s(]+)', multiLine: true).firstMatch(fullText);
    final packageMatch = RegExp(
      r'^Package:\s*([A-Za-z0-9_.]+)(?:\s+(.+))?$',
      multiLine: true,
    ).firstMatch(fullText);
    final pkg = (packageMatch?.group(1) ?? processMatch?.group(1) ?? '').trim();
    if (normalizedFilter.isNotEmpty &&
        !pkg.toLowerCase().contains(normalizedFilter) &&
        !fullText.toLowerCase().contains(normalizedFilter)) {
      continue;
    }
    final version = (packageMatch?.group(2) ?? '').trim();
    final summary = _extractDropboxSummary(fullText);
    final tag = chunk.tag.isEmpty ? defaultTag : chunk.tag;
    final type = tag.contains('anr') ? 'anr' : 'crash';
    final truncated = fullText.length > maxTraceChars;
    entries.add(
      DropboxEntry(
        timestamp: chunk.timestamp,
        tag: tag,
        type: type,
        packageName: pkg,
        version: version,
        summary: summary,
        trace: truncated
            ? '${fullText.substring(0, maxTraceChars)}\n…(已截断，共 ${fullText.length} 字符)'
            : fullText,
        truncated: truncated,
      ),
    );
    if (entries.length >= maxEntries) break;
  }
  return entries;
}

String _extractDropboxSummary(String body) {
  final subject =
      RegExp(r'^Subject:\s*(.+)$', multiLine: true).firstMatch(body)?.group(1);
  if (subject != null && subject.trim().isNotEmpty) return subject.trim();
  for (final rawLine in body.split('\n')) {
    final line = rawLine.trim();
    if (line.isEmpty) continue;
    if (line.startsWith('Caused by:') ||
        RegExp(r'^[A-Za-z0-9_.$]+(?:Exception|Error|Throwable)\b')
            .hasMatch(line)) {
      return line.length > 180 ? '${line.substring(0, 180)}…' : line;
    }
  }
  for (final rawLine in body.split('\n')) {
    final line = rawLine.trim();
    if (line.isEmpty) continue;
    if (line.startsWith('Process:') ||
        line.startsWith('PID:') ||
        line.startsWith('UID:') ||
        line.startsWith('Package:') ||
        line.startsWith('Flags:') ||
        line.startsWith('Build:') ||
        line.startsWith('Foreground:')) {
      continue;
    }
    return line.length > 180 ? '${line.substring(0, 180)}…' : line;
  }
  return '（无摘要）';
}

class _MethodMapping {
  const _MethodMapping({
    required this.obfuscatedName,
    required this.originalClass,
    required this.originalName,
    this.obfStart,
    this.obfEnd,
    this.origStart,
    this.origEnd,
  });

  final String obfuscatedName;
  final String originalClass;
  final String originalName;
  final int? obfStart;
  final int? obfEnd;
  final int? origStart;
  final int? origEnd;

  bool matchesLine(int? line) {
    if (obfStart == null || obfEnd == null) return true;
    if (line == null) return false;
    return line >= obfStart! && line <= obfEnd!;
  }

  int? mapLine(int? line) {
    if (origStart == null) return line;
    if (line == null || obfStart == null) return origStart;
    if (origEnd != null && origEnd == origStart) return origStart;
    final mapped = origStart! + (line - obfStart!);
    if (origEnd != null && mapped > origEnd!) return origEnd;
    return max(1, mapped);
  }
}

class _ClassMapping {
  _ClassMapping(this.originalName, this.obfuscatedName);
  final String originalName;
  final String obfuscatedName;
  final Map<String, List<_MethodMapping>> methods = {};
}

/// Pure-Dart ProGuard / R8 mapping.txt parser and stack-trace retracer.
class ProguardMapping {
  ProguardMapping._(this._classesByObfuscated);

  final Map<String, _ClassMapping> _classesByObfuscated;

  int get classCount => _classesByObfuscated.length;

  static final _classLine = RegExp(r'^([^\s#][^:]*?)\s*->\s*([^\s:]+):\s*$');
  static final _methodLine = RegExp(
    r'^\s+(?:(\d+):(\d+):)?\S+\s+(?:([A-Za-z0-9_$.]+)\.)?([A-Za-z0-9_$<>-]+)\([^)]*\)(?::(\d+)(?::(\d+))?)?\s*->\s*([A-Za-z0-9_$<>-]+)\s*$',
  );

  static ProguardMapping parse(String content) {
    final map = <String, _ClassMapping>{};
    _ClassMapping? current;
    for (final rawLine in content.replaceAll('\r\n', '\n').split('\n')) {
      if (rawLine.isEmpty || rawLine.startsWith('#')) continue;
      if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
        final match = _classLine.firstMatch(rawLine);
        if (match != null) {
          final original = match.group(1)!.trim();
          final obfuscated = match.group(2)!.trim();
          current = _ClassMapping(original, obfuscated);
          map[obfuscated] = current;
        } else {
          current = null;
        }
        continue;
      }
      if (current == null) continue;
      final methodMatch = _methodLine.firstMatch(rawLine);
      if (methodMatch == null) continue;
      final obfStart = methodMatch.group(1) != null
          ? int.tryParse(methodMatch.group(1)!)
          : null;
      final obfEnd = methodMatch.group(2) != null
          ? int.tryParse(methodMatch.group(2)!)
          : null;
      final origClass = methodMatch.group(3) ?? current.originalName;
      final origMethod = methodMatch.group(4)!;
      final origStart = methodMatch.group(5) != null
          ? int.tryParse(methodMatch.group(5)!)
          : null;
      final origEnd = methodMatch.group(6) != null
          ? int.tryParse(methodMatch.group(6)!)
          : null;
      final obfMethod = methodMatch.group(7)!;
      current.methods.putIfAbsent(obfMethod, () => []).add(
        _MethodMapping(
          obfuscatedName: obfMethod,
          originalClass: origClass,
          originalName: origMethod,
          obfStart: obfStart,
          obfEnd: obfEnd,
          origStart: origStart,
          origEnd: origEnd,
        ),
      );
    }
    return ProguardMapping._(map);
  }

  static final _framePattern = RegExp(
    r'^(\s*(?:at\s+))([A-Za-z0-9_$.]+)\.([A-Za-z0-9_$<>-]+)\(([^:()]*?)(?::(\d+))?\)(.*)$',
  );
  static final _exceptionPattern = RegExp(
    r'^(\s*(?:Caused by:\s+|Suppressed:\s+|Exception in thread "[^"]*"\s+)?)([A-Za-z0-9_$.]+)(:.*|\s*)$',
  );

  Map<String, Object?> retrace(String trace) {
    final output = <String>[];
    var totalFrames = 0;
    var matchedFrames = 0;

    for (final line in trace.replaceAll('\r\n', '\n').split('\n')) {
      final frame = _framePattern.firstMatch(line);
      if (frame != null) {
        totalFrames++;
        final prefix = frame.group(1)!;
        final obfClass = frame.group(2)!;
        final obfMethod = frame.group(3)!;
        final sourceFile = frame.group(4)!;
        final obfLine =
            frame.group(5) != null ? int.tryParse(frame.group(5)!) : null;
        final trailing = frame.group(6)!;

        final cls = _classesByObfuscated[obfClass];
        if (cls == null) {
          output.add(line);
          continue;
        }
        matchedFrames++;
        final candidates = cls.methods[obfMethod];
        if (candidates == null || candidates.isEmpty) {
          final file = _inferSourceFile(cls.originalName, sourceFile);
          final loc = obfLine != null ? '$file:$obfLine' : file;
          output.add('$prefix${cls.originalName}.$obfMethod($loc)$trailing');
          continue;
        }

        // Prefer exact line-range matches (supports R8 inline frames sharing a range).
        final ranged = obfLine != null
            ? candidates
                .where(
                  (m) =>
                      m.obfStart != null &&
                      m.obfEnd != null &&
                      m.matchesLine(obfLine),
                )
                .toList()
            : <_MethodMapping>[];
        final chosen = ranged.isNotEmpty
            ? ranged
            : candidates.where((m) => m.obfStart == null).take(1).toList();
        final resolved = chosen.isNotEmpty ? chosen : [candidates.first];

        for (final entry in resolved) {
          final mappedLine = entry.mapLine(obfLine);
          final file = _inferSourceFile(entry.originalClass, sourceFile);
          final loc = mappedLine != null ? '$file:$mappedLine' : file;
          output.add(
            '$prefix${entry.originalClass}.${entry.originalName}($loc)$trailing',
          );
        }
        continue;
      }

      final exc = _exceptionPattern.firstMatch(line);
      if (exc != null) {
        final cls = _classesByObfuscated[exc.group(2)!];
        if (cls != null) {
          output.add('${exc.group(1)!}${cls.originalName}${exc.group(3)!}');
          continue;
        }
      }
      output.add(line);
    }

    return {
      'retraced': output.join('\n'),
      'matchedFrames': matchedFrames,
      'totalFrames': totalFrames,
      'mappedClasses': _classesByObfuscated.length,
    };
  }

  static String _inferSourceFile(String originalClass, String existing) {
    final trimmed = existing.trim();
    if (trimmed.isNotEmpty &&
        trimmed != 'SourceFile' &&
        trimmed != 'Unknown Source' &&
        trimmed != 'Native Method') {
      return trimmed;
    }
    final simple = originalClass.split('.').last.split('\$').first;
    if (simple.isEmpty) return trimmed.isEmpty ? 'SourceFile' : trimmed;
    return '$simple.java';
  }
}
