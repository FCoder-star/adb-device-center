part of 'server.dart';

Future<void> _handle(HttpRequest request) async {
  try {
    final path = request.uri.path;
    if (path == '/api/local/quick-text') {
      final origin = request.headers.value('origin');
      final host = request.headers.value('host');
      final allowed = {'http://127.0.0.1:$_port', 'http://localhost:$_port'};
      if (request.headers.value('x-device-center-local') != '1' ||
          !{'127.0.0.1:$_port', 'localhost:$_port'}.contains(host) ||
          (origin != null && !allowed.contains(origin)) ||
          request.headers.value('sec-fetch-site') == 'cross-site') {
        return _json(request, {'error': '请从本地页面管理快捷输入'}, statusCode: HttpStatus.forbidden);
      }
      request.response.headers.set('cache-control', 'no-store');
      if (request.method == 'GET') return _json(request, {'groups': await _localPresets.read()});
      if (request.method == 'POST' && request.headers.contentType?.mimeType == 'application/json') {
        await _localPresets.save((await _body(request))['groups']);
        return _json(request, {'success': true});
      }
      return _json(request, {'error': '不支持的请求'}, statusCode: HttpStatus.methodNotAllowed);
    }
    if (path == '/api/reproductions' && request.method == 'GET') return _json(request, _testWorkflow.recordings.values.map((record) => record.toJson()).toList());
    final workflowMatch = RegExp(r'^/api/devices/([^/]+)/reproduction(?:/(start|discard))?$').firstMatch(path);
    if (workflowMatch != null) {
      final serial = Uri.decodeComponent(workflowMatch.group(1)!);
      _validateSerial(serial);
      if (_isIosSimulator(serial)) throw UnsupportedError('复现记录当前仅支持 Android');
      if (request.method == 'GET' && workflowMatch.group(2) == null) return _json(request, _testWorkflow.recordings[serial]?.toJson() ?? {'status': 'idle'});
      if (request.method == 'POST') {
        final body = await _body(request);
        if (workflowMatch.group(2) == 'start') {
          final package = body['package'] as String?;
          if (package != null) _validatePackageName(package);
          return _json(request, (await _testWorkflow.start(serial, package)).toJson());
        }
        if (workflowMatch.group(2) == 'discard') {
          await _testWorkflow.discard(serial);
          return _json(request, {'success': true});
        }
      }
    }
    final permissionsMatch = RegExp(r'^/api/devices/([^/]+)/apps/([^/]+)/permissions$').firstMatch(path);
    if (permissionsMatch != null) {
      final serial = Uri.decodeComponent(permissionsMatch.group(1)!);
      final package = Uri.decodeComponent(permissionsMatch.group(2)!);
      _validateSerial(serial); _validatePackageName(package);
      if (request.method == 'GET') return _json(request, await _appPermissions.read(serial, package));
      if (request.method == 'POST') {
        final origin = request.headers.value('origin');
        if (request.headers.contentType?.mimeType != 'application/json' || (origin != null && origin != 'http://127.0.0.1:$_port' && origin != 'http://localhost:$_port')) return _json(request, {'error': '请从本地页面确认权限操作'}, statusCode: HttpStatus.forbidden);
        return _json(request, await _appPermissions.change(serial, package, await _body(request)));
      }
    }
    final resetMatch = RegExp(r'^/api/devices/([^/]+)/apps/([^/]+)/reset-test$').firstMatch(path);
    if (resetMatch != null && request.method == 'POST') {
      final origin = request.headers.value('origin');
      if (request.headers.contentType?.mimeType != 'application/json' || (origin != null && origin != 'http://127.0.0.1:$_port' && origin != 'http://localhost:$_port')) return _json(request, {'error': '请从本地页面确认重置'}, statusCode: HttpStatus.forbidden);
      final serial = Uri.decodeComponent(resetMatch.group(1)!);
      final package = Uri.decodeComponent(resetMatch.group(2)!);
      _validateSerial(serial); _validatePackageName(package);
      if (_isIosSimulator(serial)) throw UnsupportedError('重置测试环境当前仅支持 Android');
      final body = await _body(request);
      return _json(request, await _testWorkflow.reset(serial, package, body['confirmClearData'] == true));
    }
    if (path == '/api/adb/wireless/discover' && request.method == 'GET') return _json(request, await _wirelessAdb.discover());
    final wirelessMatch = RegExp(r'^/api/adb/wireless/(pair|connect|disconnect)$').firstMatch(path);
    if (wirelessMatch != null && request.method == 'POST') {
      final origin = request.headers.value('origin');
      if (request.headers.contentType?.mimeType != 'application/json' || (origin != null && origin != 'http://127.0.0.1:$_port' && origin != 'http://localhost:$_port')) return _json(request, {'error': '请从本地页面操作无线连接'}, statusCode: HttpStatus.forbidden);
      return _json(request, await _wirelessAdb.action(wirelessMatch.group(1)!, await _body(request)));
    }
    if (path == '/api/packages/inspect' && request.method == 'POST') {
      return _json(request, await _androidArtifacts.prepare(request, '', compareOnly: true));
    }
    final artifactMatch = RegExp(r'^/api/devices/([^/]+)/packages/(prepare|prepare-local|install|discard)$').firstMatch(path);
    if (artifactMatch != null && request.method == 'POST') {
      final serial = Uri.decodeComponent(artifactMatch.group(1)!);
      _validateSerial(serial);
      if (_isIosSimulator(serial)) throw UnsupportedError('APK/AAB 安装仅支持 Android');
      final action = artifactMatch.group(2);
      if (action == 'prepare') return _json(request, await _androidArtifacts.prepare(request, serial));
      final body = await _body(request);
      if (action == 'prepare-local') {
        final localPath = body['localPath'];
        if (localPath is! String || localPath.isEmpty) throw ArgumentError('请输入本地安装包路径');
        return _json(request, await _androidArtifacts.prepare(request, serial, localPath: localPath));
      }
      if (action == 'discard') {
        await _androidArtifacts.discard(serial, body['token'] as String? ?? '');
        return _json(request, {'success': true});
      }
      return _json(request, await _androidArtifacts.install(serial, body));
    }
    final incidentMatch = RegExp(r'^/api/devices/([^/]+)/incident$').firstMatch(path);
    if (incidentMatch != null && request.method == 'POST') {
      final serial = Uri.decodeComponent(incidentMatch.group(1)!);
      _validateSerial(serial);
      if (_isIosSimulator(serial)) throw UnsupportedError('问题现场导出当前仅支持 Android');
      final body = await _body(request);
      var package = body['package'] as String?;
      if (package != null) _validatePackageName(package);
      final note = body['note'] as String? ?? '';
      if (note.length > 10000) throw ArgumentError('复现说明不能超过 10000 字');
      if (!_incidentBusy.add(serial)) throw StateError('当前设备正在采集问题现场，请等待完成');
      var reproductionLocked = false;
      try {
        Reproduction? reproduction;
        if (body['reproduction'] == true) {
          if (!_testWorkflow.busy.add(serial)) throw StateError('复现记录正在处理');
          reproductionLocked = true;
          reproduction = _testWorkflow.recordings[serial];
          if (reproduction == null) throw StateError('没有可导出的复现记录，请先开始复现');
          await reproduction.stop();
          package = reproduction.package;
        }
        final report = await captureIncident(await _requireAdb(), serial, package, note, recordedLog: reproduction?.file, reproduction: reproduction?.toJson());
        try {
          request.response.headers.contentType = ContentType('application', 'zip');
          request.response.headers.set('content-disposition', 'attachment; filename="${report.filename}"');
          request.response.headers.set('cache-control', 'no-store');
          await request.response.addStream(report.file.openRead());
          await request.response.close();
        } finally { await report.directory.delete(recursive: true); }
      } finally { _incidentBusy.remove(serial); if (reproductionLocked) _testWorkflow.busy.remove(serial); }
      return;
    }
    if (path == '/api/scrcpy/install' && request.method == 'GET') return _json(request, await _scrcpyInstaller.snapshot());
    if (path == '/api/scrcpy/install' && request.method == 'POST') {
      final origin = request.headers.value('origin');
      if (request.headers.contentType?.mimeType != 'application/json' ||
          (origin != null && origin != 'http://127.0.0.1:$_port' && origin != 'http://localhost:$_port')) {
        return _json(request, {'error': '请从本地投屏页面发起安装'}, statusCode: HttpStatus.forbidden);
      }
      return _json(request, await _scrcpyInstaller.start());
    }
    if (path == '/api/scrcpy/health' && request.method == 'GET') return _json(request, await _scrcpy.health());
    if (path == '/api/scrcpy/sessions' && request.method == 'GET') return _json(request, _scrcpy.sessions.values.map((session) => session.toJson()).toList());
    final mirrorMatch = RegExp(r'^/api/devices/([^/]+)/scrcpy/(start|stop)$').firstMatch(path);
    if (mirrorMatch != null && request.method == 'POST') {
      final serial = Uri.decodeComponent(mirrorMatch.group(1)!);
      _validateSerial(serial);
      return _json(request, mirrorMatch.group(2) == 'start'
          ? await _scrcpy.start(serial, await _body(request))
          : await _scrcpy.stop(serial));
    }
    if (path == '/api/health') return _json(request, await _health());
    if (path == '/api/devices') return _json(request, await _devices());
    if (path == '/api/catalog') {
      final serial = request.uri.queryParameters['serial'] ?? '<serial>';
      return _json(request, {
        'commands': _catalog.map((item) => item.toJson(serial)).toList(),
      });
    }
    if (path == '/api/emulators' && request.method == 'GET')
      return _json(request, await _emulators());
    if (path == '/api/commands/execute' && request.method == 'POST') {
      final body = await _body(request);
      return _json(request, await _executeCommand(body));
    }
    if (path == '/api/settings-open' && request.method == 'POST')
      return _json(request, await _settingsOpen(await _body(request)));
    final quickActionsMatch = RegExp(
      r'^/api/devices/([^/]+)/quick-actions$',
    ).firstMatch(path);
    if (quickActionsMatch != null && request.method == 'GET') {
      return _json(
        request,
        await _quickActions(Uri.decodeComponent(quickActionsMatch.group(1)!)),
      );
    }
    if (quickActionsMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _runQuickAction(
          await _body(request),
          Uri.decodeComponent(quickActionsMatch.group(1)!),
        ),
      );
    }
    if (path == '/api/emulators/start' && request.method == 'POST') {
      return _json(request, await _startEmulator(await _body(request)));
    }
    if (path == '/api/emulators/stop' && request.method == 'POST') {
      return _json(request, await _stopEmulator(await _body(request)));
    }
    final appsMatch = RegExp(r'^/api/devices/([^/]+)/apps$').firstMatch(path);
    if (appsMatch != null && request.method == 'GET') {
      return _json(
        request,
        await _apps(Uri.decodeComponent(appsMatch.group(1)!)),
      );
    }
    final appDetailsMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/([^/]+)$',
    ).firstMatch(path);
    if (appDetailsMatch != null && request.method == 'GET') {
      return _json(
        request,
        await _appDetails(
          Uri.decodeComponent(appDetailsMatch.group(1)!),
          Uri.decodeComponent(appDetailsMatch.group(2)!),
        ),
      );
    }
    final appActionMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/([^/]+)/actions$',
    ).firstMatch(path);
    if (appActionMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _appAction(
          await _body(request),
          Uri.decodeComponent(appActionMatch.group(1)!),
          Uri.decodeComponent(appActionMatch.group(2)!),
        ),
      );
    }
    final deepLinkMatch = RegExp(
      r'^/api/devices/([^/]+)/deeplink$',
    ).firstMatch(path);
    if (deepLinkMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _deepLink(
          await _body(request),
          Uri.decodeComponent(deepLinkMatch.group(1)!),
        ),
      );
    }
    final logcatMatch = RegExp(
      r'^/api/devices/([^/]+)/logcat/stream$',
    ).firstMatch(path);
    if (logcatMatch != null && request.method == 'GET') {
      return await _streamLogcat(
        request,
        Uri.decodeComponent(logcatMatch.group(1)!),
      );
    }
    final logSnapshotMatch = RegExp(
      r'^/api/devices/([^/]+)/logcat/snapshot$',
    ).firstMatch(path);
    if (logSnapshotMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _logcatSnapshot(
          await _body(request),
          Uri.decodeComponent(logSnapshotMatch.group(1)!),
        ),
      );
    }
    final crashMatch = RegExp(
      r'^/api/devices/([^/]+)/logcat/crash-recovery$',
    ).firstMatch(path);
    if (crashMatch != null && request.method == 'GET') {
      return _json(
        request,
        await _crashRecovery(
          request,
          Uri.decodeComponent(crashMatch.group(1)!),
        ),
      );
    }
    final inputTextMatch = RegExp(
      r'^/api/devices/([^/]+)/input-text$',
    ).firstMatch(path);
    if (inputTextMatch != null && request.method == 'POST')
      return _json(
        request,
        await _inputText(
          await _body(request),
          Uri.decodeComponent(inputTextMatch.group(1)!),
        ),
      );
    final settingsMatch = RegExp(
      r'^/api/devices/([^/]+)/settings$',
    ).firstMatch(path);
    if (settingsMatch != null && request.method == 'POST')
      return _json(
        request,
        await _openSettings(
          await _body(request),
          Uri.decodeComponent(settingsMatch.group(1)!),
        ),
      );
    final stayAwakeMatch = RegExp(
      r'^/api/devices/([^/]+)/stay-awake$',
    ).firstMatch(path);
    if (stayAwakeMatch != null && request.method == 'GET')
      return _json(
        request,
        await _stayAwake(Uri.decodeComponent(stayAwakeMatch.group(1)!)),
      );
    if (stayAwakeMatch != null && request.method == 'POST')
      return _json(
        request,
        await _setStayAwake(
          await _body(request),
          Uri.decodeComponent(stayAwakeMatch.group(1)!),
        ),
      );
    final memoryMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/([^/]+)/memory$',
    ).firstMatch(path);
    if (memoryMatch != null && request.method == 'GET')
      return _json(
        request,
        await _appMemory(
          Uri.decodeComponent(memoryMatch.group(1)!),
          Uri.decodeComponent(memoryMatch.group(2)!),
        ),
      );
    final prefsMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/([^/]+)/preferences$',
    ).firstMatch(path);
    if (prefsMatch != null && request.method == 'GET')
      return _json(
        request,
        await _preferences(
          Uri.decodeComponent(prefsMatch.group(1)!),
          Uri.decodeComponent(prefsMatch.group(2)!),
        ),
      );
    final prefFileMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/([^/]+)/preferences/([^/]+)$',
    ).firstMatch(path);
    if (prefFileMatch != null && request.method == 'GET')
      return _json(
        request,
        await _preferenceFile(
          Uri.decodeComponent(prefFileMatch.group(1)!),
          Uri.decodeComponent(prefFileMatch.group(2)!),
          Uri.decodeComponent(prefFileMatch.group(3)!),
        ),
      );
    final filePushMatch = RegExp(
      r'^/api/devices/([^/]+)/files/push$',
    ).firstMatch(path);
    final fileListMatch = RegExp(
      r'^/api/devices/([^/]+)/files/list$',
    ).firstMatch(path);
    if (fileListMatch != null && request.method == 'GET') {
      return _json(
        request,
        await _listFiles(request, Uri.decodeComponent(fileListMatch.group(1)!)),
      );
    }
    if (filePushMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _pushFile(request, Uri.decodeComponent(filePushMatch.group(1)!)),
      );
    }
    final filePullMatch = RegExp(
      r'^/api/devices/([^/]+)/files/pull$',
    ).firstMatch(path);
    if (filePullMatch != null && request.method == 'GET') {
      return await _pullFile(
        request,
        Uri.decodeComponent(filePullMatch.group(1)!),
      );
    }
    final installMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/install$',
    ).firstMatch(path);
    if (installMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _installApk(request, Uri.decodeComponent(installMatch.group(1)!)),
      );
    }
    final localInstallMatch = RegExp(
      r'^/api/devices/([^/]+)/apps/install-local$',
    ).firstMatch(path);
    if (localInstallMatch != null && request.method == 'POST') {
      return _json(
        request,
        await _installLocalApk(
          await _body(request),
          Uri.decodeComponent(localInstallMatch.group(1)!),
        ),
      );
    }
    final screenshotMatch = RegExp(
      r'^/api/devices/([^/]+)/screenshot$',
    ).firstMatch(path);
    if (screenshotMatch != null && request.method == 'GET') {
      return await _screenshot(
        request,
        Uri.decodeComponent(screenshotMatch.group(1)!),
      );
    }
    final clipboardMatch = RegExp(
      r'^/api/devices/([^/]+)/clipboard$',
    ).firstMatch(path);
    if (clipboardMatch != null && request.method == 'GET')
      return _json(
        request,
        await _clipboard(Uri.decodeComponent(clipboardMatch.group(1)!)),
      );
    if (clipboardMatch != null && request.method == 'POST')
      return _json(
        request,
        await _setClipboard(
          await _body(request),
          Uri.decodeComponent(clipboardMatch.group(1)!),
        ),
      );
    final timeMatch = RegExp(
      r'^/api/devices/([^/]+)/device-time$',
    ).firstMatch(path);
    if (timeMatch != null && request.method == 'GET')
      return _json(
        request,
        await _deviceTime(Uri.decodeComponent(timeMatch.group(1)!)),
      );
    if (timeMatch != null && request.method == 'POST')
      return _json(
        request,
        await _setDeviceTime(
          await _body(request),
          Uri.decodeComponent(timeMatch.group(1)!),
        ),
      );
    final recordingMatch = RegExp(
      r'^/api/devices/([^/]+)/screen-recording$',
    ).firstMatch(path);
    if (recordingMatch != null && request.method == 'GET')
      return _json(
        request,
        await _recordingStatus(Uri.decodeComponent(recordingMatch.group(1)!)),
      );
    if (recordingMatch != null && request.method == 'POST')
      return _json(
        request,
        await _startRecording(
          await _body(request),
          Uri.decodeComponent(recordingMatch.group(1)!),
        ),
      );
    if (recordingMatch != null && request.method == 'DELETE')
      return _json(
        request,
        await _stopRecording(Uri.decodeComponent(recordingMatch.group(1)!)),
      );
    final recordingDownloadMatch = RegExp(
      r'^/api/devices/([^/]+)/screen-recording/download$',
    ).firstMatch(path);
    if (recordingDownloadMatch != null && request.method == 'GET')
      return await _recordingDownload(
        request,
        Uri.decodeComponent(recordingDownloadMatch.group(1)!),
      );
    final recordingItemMatch = RegExp(
      r'^/api/devices/([^/]+)/screen-recording/([^/]+)/download$',
    ).firstMatch(path);
    if (recordingItemMatch != null && request.method == 'GET') {
      return await _recordingDownload(
        request,
        Uri.decodeComponent(recordingItemMatch.group(1)!),
        recordingId: Uri.decodeComponent(recordingItemMatch.group(2)!),
      );
    }
    final recordingHistoryMatch = RegExp(
      r'^/api/devices/([^/]+)/screen-recording/history$',
    ).firstMatch(path);
    if (recordingHistoryMatch != null && request.method == 'DELETE')
      return _json(
        request,
        await _clearRecordings(
          Uri.decodeComponent(recordingHistoryMatch.group(1)!),
        ),
      );
    final recordingDeleteMatch = RegExp(
      r'^/api/devices/([^/]+)/screen-recording/([^/]+)$',
    ).firstMatch(path);
    if (recordingDeleteMatch != null && request.method == 'DELETE')
      return _json(
        request,
        await _deleteRecording(
          Uri.decodeComponent(recordingDeleteMatch.group(1)!),
          Uri.decodeComponent(recordingDeleteMatch.group(2)!),
        ),
      );
    return await _static(request);
  } catch (error, stackTrace) {
    if (error is! UploadException && error is! ArgumentError && error is! FormatException) stderr.writeln('$error\n$stackTrace');
    _json(request, {'error': error.toString()}, statusCode: error is UploadException
        ? error.statusCode : error is ArgumentError || error is FormatException
        ? HttpStatus.badRequest : HttpStatus.internalServerError);
  }
}

Future<Map<String, dynamic>> _body(HttpRequest request) async {
  var bytes = 0;
  final chunks = <int>[];
  await for (final chunk in request.timeout(const Duration(seconds: 30))) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) throw UploadException('请求内容不能超过 1 MiB', statusCode: HttpStatus.requestEntityTooLarge);
    chunks.addAll(chunk);
  }
  final text = utf8.decode(chunks);
  return text.isEmpty
      ? <String, dynamic>{}
      : jsonDecode(text) as Map<String, dynamic>;
}


Future<void> _static(HttpRequest request) async {
  final requested = request.uri.path == '/'
      ? 'index.html'
      : request.uri.path.substring(1);
  final file = File(
    '${_publicDirectory.path}${Platform.pathSeparator}$requested',
  );
  if (!file.existsSync() ||
      !file.absolute.path.startsWith(_publicDirectory.absolute.path)) {
    request.response.statusCode = HttpStatus.notFound;
    await request.response.close();
    return;
  }
  final extension = file.path.split('.').last;
  request.response.headers.contentType = switch (extension) {
    'html' => ContentType.html,
    'css' => ContentType('text', 'css', charset: 'utf-8'),
    'js' => ContentType('application', 'javascript', charset: 'utf-8'),
    _ => ContentType.binary,
  };
  await request.response.addStream(file.openRead());
  await request.response.close();
}

void _json(HttpRequest request, Object data, {int statusCode = HttpStatus.ok}) {
  request.response.statusCode = statusCode;
  request.response.headers.contentType = ContentType.json;
  request.response.write(jsonEncode(data));
  unawaited(request.response.close());
}

