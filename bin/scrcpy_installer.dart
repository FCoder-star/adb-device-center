import 'dart:async';
import 'dart:convert';
import 'dart:io';

class ScrcpyInstaller {
  ScrcpyInstaller({required this.findBrew, required this.health});
  final Future<String?> Function() findBrew;
  final Future<Map<String, Object?>> Function() health;
  String status = 'idle';
  String? error;
  final logs = <String>[];
  Future<void>? task;

  Future<Map<String, Object?>> snapshot() async => {
    'status': status, 'error': error, 'logs': logs.toList(),
    'available': await findBrew() != null,
  };

  Future<Map<String, Object?>> start() async {
    if (status == 'installing') return snapshot();
    status = 'installing';
    error = null;
    logs.clear();
    task = _install();
    return snapshot();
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
      final brew = await findBrew();
      if (brew == null) throw StateError('未找到 Homebrew，请先从 https://brew.sh 安装 Homebrew，再重试。');
      log('正在通过 Homebrew 安装 scrcpy 及依赖，请保持本地服务运行…');
      final process = await Process.start(brew, ['install', 'scrcpy'], runInShell: false, environment: {
        'NONINTERACTIVE': '1', 'HOMEBREW_NO_AUTO_UPDATE': '1',
        'HOMEBREW_NO_INSTALL_CLEANUP': '1', 'HOMEBREW_NO_ENV_HINTS': '1',
      });
      await process.stdin.close();
      final readers = [process.stdout, process.stderr].map((stream) async {
        await for (final line in stream.transform(const Utf8Decoder(allowMalformed: true)).transform(const LineSplitter())) { log(line); }
      }).toList();
      final exitCode = await process.exitCode;
      await Future.wait(readers);
      if (exitCode != 0) throw StateError('安装失败（退出码 $exitCode）。请查看安装日志；若需要管理员权限，请在终端执行 brew install scrcpy。');
      if ((await health())['ready'] != true) throw StateError('安装命令完成，但 scrcpy 尚不可用。请查看日志，或在终端运行 brew upgrade scrcpy 后刷新状态。');
      status = 'succeeded';
      log('安装完成，scrcpy 已就绪。');
    } catch (exception) {
      error = exception.toString();
      status = 'failed';
      log(error!);
    }
  }
}
