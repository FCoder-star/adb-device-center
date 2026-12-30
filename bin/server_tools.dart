part of 'server.dart';

Future<Object> _workbench(Map<String, dynamic> body) async {
  final serial = body['serial'] as String;
  _validateSerial(serial);
  if (_isIosSimulator(serial)) throw UnsupportedError('仅支持 Android');
  final adb = await _requireAdb();
  Future<String> run(List<String> args) async {
    final result = await _run(adb, ['-s', serial, ...args]);
    if (result.exitCode != 0) throw StateError('ADB 操作失败 ${result.stderr}');
    return result.stdout.toString().trim();
  }

  switch (body['action']) {
    case 'foreground':
      for (final args in [
        ['activity', 'activities'],
        ['window', 'windows'],
      ]) {
        final dump = await run(['shell', 'dumpsys', ...args]);
        for (final key in [
          'topResumedActivity',
          'mResumedActivity',
          'ResumedActivity',
          'mFocusedApp',
          'mCurrentFocus',
        ]) {
          for (final line in dump.split('\n').where((l) => l.contains(key))) {
            final match = RegExp(r'([\w.]+)/([\w.$]+)').firstMatch(line);
            if (match != null) {
              final pkg = match[1]!, cls = match[2]!;
              return {
                '包名': pkg,
                'Activity': cls.startsWith('.') ? '$pkg$cls' : cls,
                '组件': match[0],
                '来源': key,
              };
            }
          }
        }
      }
      throw StateError('未找到前台页面，请解锁设备后刷新');
    case 'apk-info':
    case 'apk-save':
      final pkg = body['package'] as String;
      _validatePackageName(pkg);
      final paths = (await run(['shell', 'pm', 'path', pkg]))
          .split('\n')
          .map((s) => s.trim())
          .where((s) => s.startsWith('package:'))
          .map((s) => s.substring(8))
          .where((s) => s.endsWith('.apk') && !s.contains('..'))
          .toList();
      if (paths.isEmpty) throw StateError('未找到应用');
      if (body['action'] == 'apk-save') {
        final file = body['file'] as String;
        final thirdParty = await run([
          'shell',
          'pm',
          'list',
          'packages',
          '-3',
          pkg,
        ]);
        if (!thirdParty
                .split('\n')
                .map((l) => l.trim())
                .contains('package:$pkg') ||
            !paths.contains(file) ||
            !file.startsWith('/data/app/'))
          throw ArgumentError('仅可提取当前用户安装的第三方 APK');
        return _ApkDownload(serial, file);
      }
      final dump = await run(['shell', 'dumpsys', 'package', pkg]);
      final fields = <String, String>{'包名': pkg};
      for (final entry in {
        'versionName': '版本',
        'versionCode': '版本号',
        'minSdk': '最低 SDK',
        'targetSdk': '目标 SDK',
        'primaryCpuAbi': 'CPU 架构',
        'installerPackageName': '安装来源',
        'firstInstallTime': '首次安装',
        'lastUpdateTime': '上次更新',
      }.entries) {
        final value = RegExp('\\b' + entry.key + r'=(\S+(?: \d\d:\d\d:\d\d)?)')
            .firstMatch(dump)?[1];
        if (value != null) fields[entry.value] = value;
      }
      return {'fields': fields, 'paths': paths};
    case 'explorer':
      final dir = _validateDownloadDirectory(body['dir'] as String);
      String child(String key) {
        final name = body[key] as String;
        if (name.trim().isEmpty || name == '.' || name.contains('/'))
          throw ArgumentError('请输入合法文件名');
        final path = '$dir/$name';
        _validateDownloadPath(path);
        return _shellQuote(path);
      }
      final command = switch (body['op']) {
        'mkdir' => 'mkdir ${child("name")}',
        'rename' =>
          'test ! -e ${child("to")} && mv -n ${child("name")} ${child("to")}',
        'delete' => 'rm ${child("name")}',
        'rmdir' => 'rmdir ${child("name")}',
        null => null,
        _ => throw ArgumentError('不支持该文件操作'),
      };
      if (command != null) await run(['shell', command]);
      return _androidEntries(serial, dir);
    case 'ports':
      Future<List<Map<String, String>>> list(String mode) async {
        final result = await run([mode, '--list']);
        final rows = <Map<String, String>>[];
        for (final line in result.split('\n')) {
          final parts = line.trim().split(RegExp(r'\s+'));
          if (parts.length != 3 || (mode == 'forward' && parts.first != serial))
            continue;
          if (!parts.skip(1).every((s) => RegExp(r'^tcp:\d+$').hasMatch(s)))
            continue;
          rows.add({
            'mode': mode,
            'from': parts[1].substring(4),
            'to': parts[2].substring(4),
          });
        }
        return rows;
      }
      final mode = body['mode'];
      if (mode != null) {
        if (mode != 'forward' && mode != 'reverse') throw ArgumentError('方向无效');
        String port(String key) {
          final n = int.tryParse(body[key].toString()) ?? 0;
          if (n < 1 || n > 65535) throw ArgumentError('端口范围 1–65535');
          return '$n';
        }

        final from = port('from'), to = port('to');
        if (body['remove'] == true) {
          if (!(await list(mode))
              .any((r) => r['from'] == from && r['to'] == to))
            throw StateError('映射已变化，请刷新');
          await run([mode, '--remove', 'tcp:$from']);
        } else {
          await run([mode, '--no-rebind', 'tcp:$from', 'tcp:$to']);
        }
      }
      return [...await list('forward'), ...await list('reverse')];
    case 'tuning':
      const scale = ['0', '0.5', '1', '1.5', '2'];
      const options = {
        'window_animation_scale': ('global', '窗口动画', scale),
        'transition_animation_scale': ('global', '过渡动画', scale),
        'animator_duration_scale': ('global', '动画时长', scale),
        'font_scale': ('system', '字体比例', ['0.85', '1', '1.15', '1.3']),
        'show_touches': ('system', '显示触摸位置', ['0', '1']),
        'screen_off_timeout': (
          'system',
          '休眠时间',
          ['15000', '30000', '60000', '120000', '300000'],
        ),
      };
      final key = body['key'];
      if (key != null) {
        final spec = options[key];
        final value = body['value'];
        if (spec == null || !spec.$3.contains(value))
          throw ArgumentError('不支持该参数或数值');
        await run(['shell', 'settings', 'put', spec.$1, key, value]);
      }
      return Future.wait(
        options.entries.map((entry) async {
          final spec = entry.value;
          final current = await run([
            'shell',
            'settings',
            'get',
            spec.$1,
            entry.key,
          ]);
          if (key == entry.key &&
              double.tryParse(current) != double.parse(body['value']))
            throw StateError('设备未接受更改，请检查权限并刷新');
          return {
            'key': entry.key,
            'label': spec.$2,
            'choices': spec.$3,
            'current': current,
          };
        }),
      );
    case 'network':
      Future<String> read(List<String> command) async {
        try {
          return await run(['shell', ...command]);
        } catch (_) {
          return '';
        }
      }
      final wifi = await read(['cmd', 'wifi', 'status']);
      final routes = await read(['ip', '-4', 'route', 'show', 'table', 'all']);
      final gateway = RegExp(r'default via ([\d.]+) dev (wlan\d+)')
          .firstMatch(routes);
      final nic = gateway?[2] ?? 'wlan0';
      final addr = await read(['ip', '-4', 'addr', 'show', nic]);
      final fields = <String, String>{
        'Wi-Fi': wifi.split('\n').first,
        'SSID':
            RegExp(r'\bSSID: (.*?), BSSID:').firstMatch(wifi)?[1] ?? '未连接或受限',
        '信号':
            RegExp(r'RSSI: (-?\d+)')
                .firstMatch(wifi)?[1]
                ?.replaceFirstMapped(RegExp(r'$'), (_) => ' dBm') ??
            '',
        '频率': RegExp(r'Frequency: ([^,\n]+)').firstMatch(wifi)?[1] ?? '',
        '接口': nic,
        'IPv4': RegExp(r'inet ([\d./]+)').firstMatch(addr)?[1] ?? '',
        '网关': gateway?[1] ?? '',
        '私人 DNS': await read(['settings', 'get', 'global', 'private_dns_mode']),
      };
      if (body['probe'] == true) {
        for (final host in ['1.1.1.1', 'example.com']) {
          final ping = await read([
            'ping',
            '-I',
            nic,
            '-c',
            '1',
            '-W',
            '2',
            host,
          ]);
          fields[host] =
              RegExp(r'time[=<][\d.]+ ?ms').firstMatch(ping)?[0] ??
              '无回应，可能未连接或 ICMP 受限';
        }
      }
      return fields;
    case 'performance':
      final stats = await run([
        'shell',
        'dumpsys cpuinfo; cat /proc/meminfo; dumpsys battery',
      ]);
      double? number(String pattern) => double.tryParse(
        RegExp(pattern, multiLine: true).firstMatch(stats)?[1] ?? '',
      );
      final total = number(r'MemTotal:\s+(\d+)');
      final available = number(r'MemAvailable:\s+(\d+)');
      return {
        'cpu': number(r'^\s*([\d.]+)% TOTAL'),
        'memory': total != null && total > 0 && available != null
            ? 100 * (1 - available / total)
            : null,
        'temperature': number(r'temperature:\s*(-?\d+)') == null
            ? null
            : number(r'temperature:\s*(-?\d+)')! / 10,
        'battery': number(r'level:\s*(\d+)'),
      };
    case 'gesture':
      final type = body['type'];
      String coord(String key) {
        final n = body[key];
        if (n is! int || n < 0 || n > 16384) throw ArgumentError('坐标或时长无效');
        return '$n';
      }
      final args = switch (type) {
        'tap' => ['tap', coord('x'), coord('y')],
        'swipe' => [
          'swipe',
          coord('x'),
          coord('y'),
          coord('endX'),
          coord('endY'),
          coord('ms'),
        ],
        'back' => ['keyevent', '4'],
        'home' => ['keyevent', '3'],
        _ => throw ArgumentError('未知手势'),
      };
      await run(['shell', 'input', ...args]);
      return {'ok': true};
    case 'layout':
      final xml = await run([
        'shell',
        r'''f=$(mktemp /data/local/tmp/device-center.XXXXXX) || exit 1
trap 'rm -f "$f"' EXIT
uiautomator dump "$f" >/dev/null && cat "$f"''',
      ]);
      final start = xml.indexOf('<hierarchy');
      final end = xml.lastIndexOf('</hierarchy>');
      if (start < 0 || end < start) throw StateError('无法读取布局，请解锁并等待页面稳定');
      return {'xml': xml.substring(start, end + 12)};
    case 'crashes':
      final kind = (body['type'] as String? ?? 'all').trim();
      final filter = (body['package'] as String? ?? '').trim();
      if (filter.isNotEmpty) _validatePackageName(filter);
      final tags = switch (kind) {
        'crash' => const ['data_app_crash'],
        'anr' => const ['data_app_anr'],
        'all' => const ['data_app_crash', 'data_app_anr'],
        _ => throw ArgumentError('记录类型无效'),
      };
      final combined = <DropboxEntry>[];
      for (final tag in tags) {
        final result = await _run(adb, [
          '-s',
          serial,
          'shell',
          'dumpsys',
          'dropbox',
          '--print',
          tag,
        ]);
        if (result.exitCode != 0) continue;
        combined.addAll(
          parseDropboxOutput(
            result.stdout as String,
            defaultTag: tag,
            packageFilter: filter.isEmpty ? null : filter,
            maxEntries: 25,
          ),
        );
      }
      combined.sort((a, b) => b.timestamp.compareTo(a.timestamp));
      return {
        'entries': combined.take(30).map((e) => e.toJson()).toList(),
      };
    // commands
    default:
      throw ArgumentError('未知操作');
  }
}

class _ApkDownload {
  final String serial, path;
  _ApkDownload(this.serial, this.path);
}
