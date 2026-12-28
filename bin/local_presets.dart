import 'dart:convert';
import 'dart:io';

List<Map<String, Object?>> validatePresets(Object? data) {
  if (data is! List || data.length > 50) throw ArgumentError('最多保存 50 个快捷输入分组');
  String text(Object? value, int limit) {
    if (value is! String || value.length > limit)
      throw ArgumentError('快捷输入字段格式或长度无效');
    return value;
  }

  return data.map((raw) {
    if (raw is! Map || raw['fields'] is! List)
      throw ArgumentError('快捷输入分组格式无效');
    final fields = raw['fields'] as List;
    if (fields.length > 50) throw ArgumentError('每组最多保存 50 个字段');
    return <String, Object?>{
      'category': text(raw['category'], 80),
      'title': text(raw['title'], 120),
      'fields': fields.map((field) {
        if (field is! Map ||
            (field['sensitive'] != null && field['sensitive'] is! bool))
          throw ArgumentError('快捷输入字段格式无效');
        return <String, Object?>{
          'label': text(field['label'], 80),
          'value': text(field['value'], 4096),
          'sensitive': field['sensitive'] == true,
        };
      }).toList(),
    };
  }).toList();
}

/// Local data lives outside public/ and is excluded from source distributions.
class LocalPresets {
  LocalPresets(this.file);
  final File file;
  bool _saving = false;

  Future<List<Map<String, Object?>>> read() async {
    if (!await file.exists()) return [];
    if (await file.length() > 1024 * 1024) throw StateError('本机快捷输入配置过大');
    return validatePresets(jsonDecode(await file.readAsString()));
  }

  Future<void> save(Object? groups) async {
    final data = validatePresets(groups);
    final encoded = '${const JsonEncoder.withIndent('  ').convert(data)}\n';
    if (utf8.encode(encoded).length > 1024 * 1024)
      throw ArgumentError('快捷输入配置不能超过 1 MiB');
    if (_saving) throw StateError('配置正在保存，请稍后重试');
    _saving = true;
    final temporary = File('${file.path}.$pid.tmp');
    try {
      await file.parent.create(recursive: true);
      await temporary.create();
      if (!Platform.isWindows) {
        for (final entry in [
          ('700', file.parent.path),
          ('600', temporary.path),
        ]) {
          final result = await Process.run('/bin/chmod', [entry.$1, entry.$2]);
          if (result.exitCode != 0) throw StateError('无法设置本机配置文件权限');
        }
      }
      await temporary.writeAsString(encoded, flush: true);
      await temporary.rename(file.path);
    } finally {
      if (await temporary.exists()) await temporary.delete();
      _saving = false;
    }
  }
}
