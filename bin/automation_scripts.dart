import 'dart:convert';
import 'dart:io';

const _allowedStepTypes = {
  'tap',
  'swipe',
  'back',
  'home',
  'wait',
  'wait-node',
};

const _allowedMatchBy = {'any', 'text', 'resourceId', 'desc'};

List<Map<String, Object?>> validateAutomationScripts(Object? data) {
  if (data is! List || data.length > 50) {
    throw ArgumentError('最多保存 50 条自动化脚本');
  }

  String text(Object? value, int limit, String label, {bool required = false}) {
    if (value is! String || value.length > limit) {
      throw ArgumentError('$label 格式或长度无效');
    }
    if (required && value.trim().isEmpty) {
      throw ArgumentError('$label 不能为空');
    }
    return value;
  }

  int boundedInt(Object? value, int min, int max, String label) {
    if (value is! int || value < min || value > max) {
      throw ArgumentError('$label 需在 $min 到 $max 之间');
    }
    return value;
  }

  Map<String, Object?> validateStep(Object? raw) {
    if (raw is! Map) throw ArgumentError('步骤格式无效');
    final type = raw['type'];
    if (type is! String || !_allowedStepTypes.contains(type)) {
      throw ArgumentError('不支持的步骤类型');
    }
    switch (type) {
      case 'back':
      case 'home':
        return {'type': type};
      case 'wait':
        final ms = raw['ms'] == null
            ? 1000
            : boundedInt(raw['ms'], 100, 60000, '等待时长');
        return {'type': 'wait', 'ms': ms};
      case 'tap':
        final step = <String, Object?>{
          'type': 'tap',
          'x': boundedInt(raw['x'], 0, 16384, '点击 X 坐标'),
          'y': boundedInt(raw['y'], 0, 16384, '点击 Y 坐标'),
        };
        if (raw['width'] != null || raw['height'] != null) {
          step['width'] = boundedInt(raw['width'], 1, 16384, '画面宽度');
          step['height'] = boundedInt(raw['height'], 1, 16384, '画面高度');
        }
        return step;
      case 'swipe':
        final step = <String, Object?>{
          'type': 'swipe',
          'x': boundedInt(raw['x'], 0, 16384, '起点 X 坐标'),
          'y': boundedInt(raw['y'], 0, 16384, '起点 Y 坐标'),
          'endX': boundedInt(raw['endX'], 0, 16384, '终点 X 坐标'),
          'endY': boundedInt(raw['endY'], 0, 16384, '终点 Y 坐标'),
          'ms': boundedInt(raw['ms'], 1, 10000, '滑动时长'),
        };
        if (raw['width'] != null || raw['height'] != null) {
          step['width'] = boundedInt(raw['width'], 1, 16384, '画面宽度');
          step['height'] = boundedInt(raw['height'], 1, 16384, '画面高度');
        }
        return step;
      case 'wait-node':
        final matchBy = raw['matchBy'] ?? 'any';
        if (matchBy is! String || !_allowedMatchBy.contains(matchBy)) {
          throw ArgumentError('控件匹配方式无效');
        }
        final query = text(raw['query'], 200, '控件关键词', required: true).trim();
        final timeoutSec = raw['timeoutSec'] == null
            ? 10
            : boundedInt(raw['timeoutSec'], 1, 60, '等待超时');
        if (raw['tapOnMatch'] != null && raw['tapOnMatch'] is! bool) {
          throw ArgumentError('自动点击标记无效');
        }
        return {
          'type': 'wait-node',
          'matchBy': matchBy,
          'query': query,
          'timeoutSec': timeoutSec,
          'tapOnMatch': raw['tapOnMatch'] == true,
        };
      default:
        throw ArgumentError('不支持的步骤类型');
    }
  }

  return data.map((raw) {
    if (raw is! Map || raw['steps'] is! List) {
      throw ArgumentError('脚本格式无效');
    }
    final steps = raw['steps'] as List;
    if (steps.length > 200) {
      throw ArgumentError('单条脚本最多保存 200 步');
    }
    return <String, Object?>{
      'id': text(raw['id'], 80, '脚本 ID', required: true).trim(),
      'name': text(raw['name'], 120, '脚本名称', required: true).trim(),
      'updatedAt': raw['updatedAt'] == null
          ? DateTime.now().toUtc().toIso8601String()
          : text(raw['updatedAt'], 40, '更新时间'),
      'steps': steps.map(validateStep).toList(),
    };
  }).toList();
}

/// Persists local automation scripts under `.device-center/local/` (or macOS App Support).
class AutomationScriptsStore {
  AutomationScriptsStore(this.file);
  final File file;
  bool _saving = false;

  Future<List<Map<String, Object?>>> read() async {
    if (!await file.exists()) return [];
    if (await file.length() > 1024 * 1024) {
      throw StateError('本机自动化脚本文件过大');
    }
    return validateAutomationScripts(jsonDecode(await file.readAsString()));
  }

  Future<void> save(Object? scripts) async {
    final data = validateAutomationScripts(scripts);
    final encoded = '${const JsonEncoder.withIndent('  ').convert(data)}\n';
    if (utf8.encode(encoded).length > 1024 * 1024) {
      throw ArgumentError('自动化脚本配置不能超过 1 MiB');
    }
    if (_saving) throw StateError('脚本正在保存，请稍后重试');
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
          if (result.exitCode != 0) throw StateError('无法设置本机脚本文件权限');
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
