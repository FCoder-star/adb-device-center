// Feature functions; shared state and requests are defined in core.js.
function showTransfer(serial, focus) {
  state.transferSerial = serial;
  const ios = isIosDevice();
  $('#transfer-device').textContent = ios ? `目标：${selectedDevice()?.model || serial} · ${state.logPackage || '请先选择应用'}` : `目标：${serial} · 共享存储目录`;
  $('#push-directory').value = ios ? 'Documents' : '/sdcard/Download';
  $('#push-directory-label').textContent = ios ? '应用沙盒目录' : '设备目录';
  $('#push-hint').textContent = ios ? '文件写入所选应用的沙盒；请先选择目标应用。' : '支持多选，或将文件拖到页面上直接推送至公共 Download 目录。同名文件会覆盖，单文件最大 1 GiB。';
  $('#pull-path').closest('label').firstChild.textContent = ios ? '应用沙盒文件路径' : '设备文件路径';
  $('#open-file-browser').textContent = '浏览设备文件';
  $('#pull-path').value = ios ? 'Documents/' : '/sdcard/Download/';
  $('#install-form h2').textContent = ios ? '安装 Simulator App' : '解析 APK / AAB 并安装';
  $('#install-file').accept = ios ? '.zip,application/zip' : '.apk,.aab,application/vnd.android.package-archive';
  $('#install-form button[type="submit"]').textContent = ios ? '安装到设备' : '解析并对比版本';
  $('#install-local-path').placeholder = ios ? '/path/to/Runner.app' : '/Users/name/Downloads/app-release.apk';
  $('#replace-existing').closest('label').classList.toggle('hidden', ios);
  $('#transfer-panel').classList.remove('hidden');
  $('#transfer-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (focus === 'install') $('#install-file').click();
}

async function openRemoteFileBrowser() {
  if (!state.transferSerial) return;
  if (isIosDevice() && !state.logPackage) { $('#transfer-output').textContent = '请先在页面顶部选择目标应用。'; return; }
  $('#remote-file-browser').classList.remove('hidden');
  await loadRemoteDirectory(isIosDevice() ? 'Documents' : '/sdcard');
}

async function loadRemoteDirectory(path) {
  const request = beginTargetRequest('remote-directory', { serial: state.transferSerial });
  const list = $('#remote-file-list');
  if (!request.serial) return;
  $('#remote-browser-path').textContent = path;
  list.innerHTML = '<div class="empty">正在读取模拟器文件…</div>';
  try {
    const parameters = new URLSearchParams({ path, ...(isIosDevice() ? { package: request.packageName } : {}) });
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/files/list?${parameters}`, { signal: request.signal });
    if (!request.current() || state.transferSerial !== request.serial) return;
    const parentMarkup = result.parent ? `<button class="remote-entry" type="button" data-directory="${escapeHtml(result.parent)}"><span>..</span><small>返回上级目录</small></button>` : '';
    const entryMarkup = result.entries.map((entry) => `<button class="remote-entry" type="button" ${entry.isDirectory ? `data-directory="${escapeHtml(entry.path)}"` : `data-file="${escapeHtml(entry.path)}"`}><span>${entry.isDirectory ? '目录' : '文件'} · ${escapeHtml(entry.name)}</span><small>${entry.isDirectory ? '进入' : '选择'}</small></button>`).join('');
    list.innerHTML = parentMarkup + entryMarkup || '<div class="empty">当前目录为空</div>';
    list.querySelectorAll('[data-directory]').forEach((button) => button.onclick = () => { if (request.current()) loadRemoteDirectory(button.dataset.directory); });
    list.querySelectorAll('[data-file]').forEach((button) => button.onclick = () => {
      if (!request.current()) return;
      $('#pull-path').value = button.dataset.file;
      $('#remote-file-browser').classList.add('hidden');
      $('#transfer-output').textContent = `已选择模拟器文件：${button.dataset.file}`;
    });
  } catch (error) { if (request.current()) list.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

let filePushBusy = false;
let filePushNoticeTimer;
function notifyFilePush(message) {
  clearTimeout(filePushNoticeTimer);
  $('#file-push-notice').textContent = message;
  $('#file-push-notice').classList.remove('hidden');
  if (!filePushBusy) filePushNoticeTimer = setTimeout(() => $('#file-push-notice').classList.add('hidden'), 8000);
}

function canPushFiles() {
  const device = selectedDevice();
  if (!device || device.state !== 'device') { notifyFilePush('请先在左侧选择已连接的手机或运行中的模拟器。'); return false; }
  if (!hasCapability(isIosDevice() ? 'sandboxFiles' : 'sharedFiles')) { notifyFilePush('当前设备不支持文件推送。'); return false; }
  return true;
}

function openFilePush() {
  if (!canPushFiles()) return false;
  // Show the transfer panel immediately; Android file transfer needs no app lookup.
  markWorkspaceNav('#show-app-debug');
  ['#welcome', '#device-command-home', '#command-panel', '#emulator-panel'].forEach((id) => $(id).classList.add('hidden'));
  $('#app-debug-panel').classList.remove('hidden');
  openSidebarForTab(document.querySelector('.app-debug-content:not(.hidden)')?.id.replace('app-tab-', '') || 'apps');
  $('#app-debug-device').textContent = `目标：${selectedDevice().model || state.selectedSerial}`;
  applyDeviceCapabilities();
  selectAppTab('files');
  if (isIosDevice() && state.appsSerial !== state.selectedSerial && !state.appsLoading) loadApps();
  return true;
}

async function uploadFile(event) {
  event.preventDefault();
  await pushFiles(Array.from($('#push-file').files), $('#push-directory').value);
}

async function pushFiles(files, targetDirectory) {
  if (filePushBusy) { notifyFilePush('正在推送文件，请等待当前批次完成。'); return; }
  if (!canPushFiles() || !files.length) return;
  const serial = state.selectedSerial;
  const ios = isIosDevice();
  const bundleId = state.logPackage;
  const directory = targetDirectory.trim().replace(/\/+$/, '') || (ios ? 'Documents' : '/sdcard/Download');
  if (ios && !bundleId) { notifyFilePush('请先选择目标 iOS 应用，再推送文件。'); return; }
  const output = $('#transfer-output');
  const target = `${selectedDevice().model || serial} (${serial})`;
  const results = [];
  let succeeded = 0;
  filePushBusy = true;
  $('#push-form button[type="submit"]').disabled = true;
  try {
    for (const [index, file] of files.entries()) {
      const progress = `正在推送 ${index + 1}/${files.length}：${file.name} → ${target}`;
      output.textContent = [...results, progress].join('\n');
      notifyFilePush(progress);
      try {
        if (file.size > 1024 ** 3) throw new Error('文件不能超过 1 GiB');
        if (!file.size) throw new Error('文件为空，或拖入的是文件夹；请选择非空文件');
        const result = await api(`/api/devices/${encodeURIComponent(serial)}/files/push`, {
          method: 'POST',
          headers: { 'X-Remote-Path-Encoded': encodeURIComponent(`${directory}/${file.name}`), ...(ios ? { 'X-App-Bundle-Id': bundleId } : {}) },
          body: file,
        });
        results.push(`成功：${file.name} → ${result.remotePath}`);
        succeeded += 1;
      } catch (error) { results.push(`失败：${file.name} · ${error.message}`); }
    }
  } finally {
    filePushBusy = false;
    $('#push-form button[type="submit"]').disabled = false;
    const summary = `目标：${target}\n推送完成：${succeeded} 个成功，${files.length - succeeded} 个失败`;
    output.textContent = [summary, ...results].join('\n');
    notifyFilePush(summary);
  }
}

async function downloadFile(event) {
  event.preventDefault();
  const remotePath = $('#pull-path').value.trim();
  const output = $('#transfer-output');
  if (!state.transferSerial || !remotePath) return;
  if (isIosDevice() && !state.logPackage) { output.textContent = '请先选择目标应用。'; return; }
  output.textContent = `正在下载 ${remotePath}…`;
  try {
    const parameters = new URLSearchParams({ path: remotePath, ...(isIosDevice() ? { package: state.logPackage } : {}) });
    const response = await fetch(`/api/devices/${encodeURIComponent(state.transferSerial)}/files/pull?${parameters}`);
    if (!response.ok) throw new Error(await readErrorMessage(response, '下载失败'));
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = remotePath.split('/').pop() || 'download.bin'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    output.textContent = `已下载 ${(blob.size / 1024).toFixed(1)} KiB 到电脑。`;
  } catch (error) { output.textContent = error.message; }
}

async function installApk(event) {
  event.preventDefault();
  if (!isIosDevice()) { await prepareAndroidPackage($('#install-file').files[0], $('#install-local-path').value.trim()); return; }
  const file = $('#install-file').files[0];
  const localPath = $('#install-local-path').value.trim();
  if (!state.transferSerial || (!file && !localPath)) return;
  const request = beginTargetRequest('ios-install', { serial: state.transferSerial });
  const output = $('#transfer-output');
  output.textContent = `正在安装 ${localPath || file.name}…`;
  try {
    const result = localPath
      ? await api(`/api/devices/${encodeURIComponent(request.serial)}/apps/install-local`, { method: 'POST', signal: request.signal, body: JSON.stringify({ localPath, replaceExisting: $('#replace-existing').checked }) })
      : await api(`/api/devices/${encodeURIComponent(request.serial)}/apps/install`, { method: 'POST', signal: request.signal, headers: { 'X-File-Name': encodeURIComponent(file.name), 'X-Replace-Existing': String($('#replace-existing').checked) }, body: file });
    if (result.success && localPath) rememberApkPath(localPath);
    if (!request.current()) return;
    output.textContent = result.success ? `安装成功\n${result.stdout}` : `安装失败\n${result.stdout}\n${result.stderr}`;
  } catch (error) { if (request.current()) output.textContent = error.message; }
}

function recentApkPaths() {
  try {
    const items = JSON.parse(localStorage.getItem('adb-device-center.recent-apk-paths') || '[]');
    return Array.isArray(items) ? items.filter((item) => typeof item === 'string') : [];
  } catch (_) { return []; }
}

function renderRecentApkPaths() {
  $('#recent-apk-paths').innerHTML = recentApkPaths().map((path) => `<option value="${escapeHtml(path)}"></option>`).join('');
}

function rememberApkPath(path) {
  const paths = [path, ...recentApkPaths().filter((item) => item !== path)].slice(0, 5);
  try { localStorage.setItem('adb-device-center.recent-apk-paths', JSON.stringify(paths)); } catch (_) {}
  renderRecentApkPaths();
}

