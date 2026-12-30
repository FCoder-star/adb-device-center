// Keep the active workspace entry and its breadcrumb in sync.
function markWorkspaceNav(target) {
  const current = $(target);
  document.querySelectorAll('.sidebar [data-feature], #device-actions button').forEach(button => {
    const active = button === current;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'page' : 'false');
  });
  window.dispatchEvent(new CustomEvent('workspace-active', {detail:current}));
  setTopbarBreadcrumb(current.title || current.textContent.trim());
}

function setTopbarBreadcrumb(section, page = '') {
  $('#breadcrumb-section').textContent = section;
  $('#breadcrumb-page').textContent = page;
  $('#breadcrumb-page').classList.toggle('hidden', !page);
  $('#breadcrumb-divider').classList.toggle('hidden', !page);
  $('.topbar-breadcrumb').title = [section, page].filter(Boolean).join(' / ');
}

function syncGlobalTargets() {
  if (state.globalTargetSerial !== state.selectedSerial) {
    state.globalTargetSerial = state.selectedSerial;
    state.appLoadRequest = (state.appLoadRequest || 0) + 1; state.appsLoading = false;
    state.appsSerial = null; state.apps = []; state.logPackage = '';
    renderLogPackageOptions();
    $('#app-target-package').disabled = true;
  }
  const deviceSelect = $('#global-device');
  const options = $('#device-options');
  options.replaceChildren();
  for (const device of state.devices) {
    const transport = ({ usb: 'USB', wireless: '无线', emulator: '模拟器' })[device.connectionKind];
    const platform = device.platform === 'ios' ? (device.kind === 'physical' ? 'iOS' : 'iOS Simulator') : 'Android';
    const name = displayDeviceName(device);
    const parts = [name, transport, platform, device.osVersion || device.androidVersion,
      name === device.serial ? '' : device.serial, device.state === 'device' ? '' : device.state];
    const option = new Option(parts.filter(Boolean).join(' · '), device.serial);
    option.disabled = device.state !== 'device';
    options.append(option);
  }
  options.hidden = !state.devices.length;
  deviceSelect.value = state.selectedSerial || '';
  const current = selectedDevice();
  const caption = $('#device-caption');
  caption.textContent = current ? displayDeviceName(current) : state.devices.length ? '选择设备' : '连接设备';
  caption.classList.toggle('online', Boolean(current));
  deviceSelect.title = current ? deviceSelect.selectedOptions[0]?.textContent : '选择设备或管理连接';
  const ready = selectedDevice()?.state === 'device' && hasCapability('apps');
  $('#global-refresh-apps').disabled = !ready || Boolean(state.appsLoading);
  if (!ready) {
    state.logPackage = ''; state.apps = []; state.appsSerial = null;
    state.appLoadRequest = (state.appLoadRequest || 0) + 1; state.appsLoading = false;
    renderLogPackageOptions();
    $('#app-target-package').innerHTML = `<option value="">${state.selectedSerial ? '此设备暂不支持应用操作' : '请先连接设备'}</option>`;
    $('#app-target-package').disabled = true;
  }
}

let deviceRefreshRequest = 0;
let catalogLoadRequest = 0;
function isDeviceHomeVisible() {
  return !$('#welcome').classList.contains('hidden') || !$('#device-command-home').classList.contains('hidden');
}

async function refreshDevices(snapshot) {
  const request = ++deviceRefreshRequest;
  try {
    const [health, discovered] = await Promise.all([api('/api/health'), Array.isArray(snapshot) ? snapshot : api('/api/devices')]);
    if (request !== deviceRefreshRequest) return;
    const devices = orderDevices(discovered);
    state.devices = devices;
    $('#connection-status').classList.toggle('online', health.ready);
    const readyPlatforms = [health.platforms?.android?.ready ? 'Android' : '', health.platforms?.iosSimulator?.ready ? 'iOS Simulator' : '', health.platforms?.iosPhysical?.ready ? 'iOS 真机' : ''].filter(Boolean);
    $('#connection-status').lastChild.textContent = health.ready ? `${readyPlatforms.join(' + ')} 已就绪` : '未找到可用设备工具链';
    if (state.selectedSerial && !devices.some((device) => device.serial === state.selectedSerial && device.state === 'device')) {
      state.disconnectedSerial = state.selectedSerial;
      if (state.logcatSource) stopLogcat('当前连接已断开');
      state.selectedSerial = null; state.transferSerial = null; state.logPackage = ''; state.apps = [];
    }
    if (!state.selectedSerial && devices.some(d => d.state === "device" && d.serial === state.disconnectedSerial)) state.selectedSerial = state.disconnectedSerial;
    if (!state.selectedSerial && !state.connectionExplicit && !state.disconnectedSerial && devices.some((device) => device.state === 'device')) state.selectedSerial = discovered.find((device) => device.state === 'device').serial;
    updateDeviceOverview();
    syncGlobalTargets();
    await loadCatalog({ preserveView: !isDeviceHomeVisible() });
    if (request !== deviceRefreshRequest) return;
    if (state.selectedSerial && hasCapability('apps') && state.appsSerial !== state.selectedSerial && !state.appsLoading) await loadApps();
  } catch (error) {
    if (request === deviceRefreshRequest) {
      if (!state.selectedSerial) $('#device-caption').textContent = '设备读取失败';
      $('#global-device').title = error.message;
      notifyFilePush(error.message);
    }
  }
}

function inspectionIcon(id) {
  const paths = {
    cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
    memory: 'M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M5 17v2m5-2v2m4-2v2m5-2v2',
    display: 'M2 4h20v13H2zM12 17v3m-4 0h8',
    battery: 'M2 7h17v10H2zM22 10v4M6 10v4m4-4v4',
    thermal: 'M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0M17 7h3m-3 4h2',
    storage: 'M2 14h20v6H2zM2 14l4-10h12l4 10M6 17h1m3 0h1',
    kernel: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
    identity: 'M3 5h18v14H3zM7 10a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M6 15q2.5-3 5 0m3-5h4m-4 4h3',
  };
  const path = paths[id] || 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5';
  return sidebarIcon(`<path d="${path}"/>`);
}

async function loadCatalog({ preserveView = false } = {}) {
  const request = ++catalogLoadRequest;
  const serial = state.selectedSerial;
  if (isIosDevice()) {
    state.catalog = [];
    state.selectedCommand = null;
    $('#command-list').innerHTML = '';
    $('#device-command-grid').innerHTML = isIosPhysicalDevice() ? '<div class="empty">iOS 真机已连接。第一阶段仅进行设备识别与基本信息展示，未验证的真机命令均保持关闭。</div>' : '<div class="empty">iOS Simulator 不开放 Android Shell 硬件检测；可在“应用调试”中使用应用、日志、媒体与沙盒文件功能。</div>';
    if (!preserveView) renderDeviceCommandHome();
    applyDeviceCapabilities();
    return;
  }
  const commands = (await api(`/api/catalog?serial=${encodeURIComponent(serial || '<serial>')}`)).commands;
  if (request !== catalogLoadRequest || serial !== state.selectedSerial) return;
  state.catalog = commands;
  if (!state.selectedCommand) state.selectedCommand = state.catalog[0]?.id;
  $('#command-list').innerHTML = '';
  $('#device-command-grid').innerHTML = state.catalog.map((command) => `<button class="device-command-card" data-id="${escapeHtml(command.id)}"><strong>${inspectionIcon(command.id)}${escapeHtml(command.title)}</strong><span>${escapeHtml(command.category)}</span><small class="hardware-summary" data-summary="${escapeHtml(command.id)}">正在读取设备信息…</small></button>`).join('');
  if (!state.selectedSerial) $('#device-command-grid').querySelectorAll('.hardware-summary').forEach((el) => { el.textContent = '连接设备后自动读取。'; });
  $('#device-command-grid').querySelectorAll('.device-command-card').forEach((button) => button.onclick = () => { state.selectedCommand = button.dataset.id; renderCommand(); });
  if (!preserveView) renderDeviceCommandHome();
  applyDeviceCapabilities();
}

function renderDeviceCommandHome() {
  markWorkspaceNav('#show-device-home');
  setTopbarBreadcrumb(isIosDevice() ? '设备信息' : '硬件检测');
  $('#command-panel').classList.add('hidden'); $('#emulator-panel').classList.add('hidden'); $('#app-debug-panel').classList.add('hidden');
  const device = selectedDevice();
  $('#device-command-home h1').textContent = isIosDevice() ? '设备信息' : '设备检测';
  $('#device-command-home .description').textContent = isIosPhysicalDevice() ? '当前为 iOS 真机，已通过 Xcode CoreDevice 读取连接状态与基本信息。' : isIosDevice() ? '当前为 iOS Simulator，可在应用调试中使用应用管理、实时日志、媒体与沙盒文件能力。' : '选择检测项目后查看执行命令、参数说明、兼容回退和结构化结果。';
  $('#device-command-target').textContent = device ? `目标：${device.model || device.serial}` : '未选择设备';
  if (!state.selectedSerial && !state.devices.length) {
    // No device yet: keep the welcome guide visible instead of an empty grid.
    $('#device-command-home').classList.add('hidden');
    $('#welcome').classList.remove('hidden');
    return;
  }
  $('#welcome').classList.add('hidden'); $('#device-command-home').classList.remove('hidden');
  updateDeviceOverview();
  if (hasCapability('hardwareInspection')) loadHardwareOverview();
}

function updateDeviceOverview() {
  const holder = $('#device-overview');
  const device = state.devices.find((item) => item.serial === state.selectedSerial);
  if (!device) { holder.classList.add('hidden'); return; }
  const chip = (label, value) => value ? `<span class="ov-chip"><i>${escapeHtml(label)}</i><b>${escapeHtml(value)}</b></span>` : '';
  holder.innerHTML = [
    chip('平台', device.platform === 'ios' ? 'iOS' : 'Android'),
    chip('类型', device.isEmulator ? `模拟器${device.avdName ? ` · ${device.avdName}` : ''}` : '真机'),
    chip('型号', device.model),
    chip(device.platform === 'ios' ? 'iOS' : 'Android', device.osVersion ? `${device.osVersion}${device.sdk ? ` · API ${device.sdk}` : ''}` : null),
    chip('ABI', device.abi),
    chip('连接', device.platform === 'ios' && device.kind === 'physical' ? [device.transport === 'wired' ? '有线' : device.transport, device.pairingState === 'paired' ? '已配对' : device.pairingState].filter(Boolean).join(' · ') : null),
    chip(device.platform === 'ios' ? 'UDID' : 'Serial', device.nativeId || device.serial),
  ].join('');
  holder.classList.remove('hidden');
}

async function showEmulators() {
  markWorkspaceNav('#show-emulators');
  $('#welcome').classList.add('hidden'); $('#device-command-home').classList.add('hidden'); $('#command-panel').classList.add('hidden'); $('#app-debug-panel').classList.add('hidden'); $('#emulator-panel').classList.remove('hidden');
  const status = $('#sdk-status'); const list = $('#avd-list'); status.textContent = '正在检查 Android Emulator 与 iOS Simulator…'; list.innerHTML = '';
  try {
    const result = await api('/api/emulators');
    if (!result.available) { status.textContent = result.reason; return; }
    const ready = [result.android?.available ? 'Android Emulator' : '', result.ios?.available ? 'iOS Simulator' : ''].filter(Boolean);
    status.textContent = `${ready.join(' + ')} 已就绪`;
    const physicalMarkup = state.devices.filter((device) => device.platform !== 'ios' && !device.isEmulator).map((device) => {
      const online = device.state === 'device'; const label = escapeHtml(online ? '已连接' : device.state === 'offline' ? '离线' : device.state);
      return `<div class="avd ${online ? 'running' : 'offline'}"><div><strong>${escapeHtml(device.model || device.serial)}</strong><small>真机 · ${label} · ${escapeHtml(device.serial)} · Android ${escapeHtml(device.androidVersion || '未知')} · ${escapeHtml(device.abi || 'ABI 未知')}</small></div><span class="running-indicator">真机 · ${label}</span><div class="avd-actions"><button class="button" data-target-device="${escapeHtml(device.serial)}" ${online ? '' : 'disabled'}>设为目标</button></div></div>`;
    }).join('');
    const running = state.devices.filter((device) => device.platform !== 'ios' && device.isEmulator);
    const runningByAvd = new Map(running.filter((device) => device.avdName).map((device) => [device.avdName, device]));
    const unassignedMarkup = running.filter((device) => !device.avdName || !result.avds.includes(device.avdName)).map((device) => {
      const online = device.state === 'device';
      const label = escapeHtml(online ? '运行中' : device.state === 'offline' ? '离线中' : device.state);
      return `<div class="avd ${online ? 'running' : 'offline'}"><div><strong>${escapeHtml(device.avdName || device.model || device.serial)}</strong><small>${label} · ${escapeHtml(device.serial)}${device.avdName && device.model ? ` · ${escapeHtml(device.model)}` : ''}</small></div><span class="running-indicator">${label}</span><div class="spacer"></div><button class="button" data-stop="${escapeHtml(device.serial)}" ${online ? '' : 'disabled'}>关闭</button></div>`;
    }).join('');
    const availableMarkup = result.avds.length ? result.avds.map((avd) => {
      const device = runningByAvd.get(avd);
      if (device) {
        const online = device.state === 'device';
        const label = escapeHtml(online ? '运行中' : device.state === 'offline' ? '离线中' : device.state);
        return `<div class="avd ${online ? 'running' : 'offline'}"><div><strong>${escapeHtml(avd)}</strong><small>${label} · ${escapeHtml(device.serial)}${device.model ? ` · ${escapeHtml(device.model)}` : ''}</small></div><span class="running-indicator">${label}</span><div class="avd-actions"><button class="button" data-stop="${escapeHtml(device.serial)}" ${online ? '' : 'disabled'}>关闭</button></div></div>`;
      }
      return `<div class="avd"><div><strong>${escapeHtml(avd)}</strong><small>Android Virtual Device</small></div><div class="spacer"></div><label class="check"><input type="checkbox" data-cold="${escapeHtml(avd)}">冷启动</label><button class="button primary" data-avd="${escapeHtml(avd)}">启动</button></div>`;
    }).join('') : '<div class="empty">未创建 AVD。请使用 Android Studio 或 avdmanager 创建模拟器。</div>';
    const iosDevices = result.ios?.devices || [];
    const iosMarkup = result.ios?.available ? `<div class="simulator-section"><div class="side-label">iOS Simulator</div>${iosDevices.length ? iosDevices.map((device) => {
      const booted = device.state === 'device';
      return `<div class="avd ${booted ? 'running' : ''}"><div><strong>${escapeHtml(device.model)}</strong><small>iOS ${escapeHtml(device.osVersion || '未知')} · ${escapeHtml(device.nativeId)}</small></div><span class="running-indicator">${booted ? '运行中' : '已关闭'}</span><div class="avd-actions">${booted ? `<button class="button" data-target-device="${escapeHtml(device.serial)}">设为目标</button><button class="button" data-stop="${escapeHtml(device.serial)}">关闭</button>` : `<button class="button primary" data-ios-simulator="${escapeHtml(device.serial)}">启动</button>`}</div></div>`;
    }).join('') : '<div class="empty">没有可用的 iOS Simulator。</div>'}</div>` : '<div class="empty">未找到完整 Xcode 或 iOS Simulator runtime。</div>';
    const androidMarkup = `<div class="simulator-section"><div class="side-label">Android</div>${physicalMarkup}${unassignedMarkup}${availableMarkup}</div>`;
    list.innerHTML = `${androidMarkup}${iosMarkup}`;
    list.querySelectorAll('[data-target-device]').forEach((button) => button.onclick = () => {
      const targetSerial = button.dataset.targetDevice;
      chooseConnection(targetSerial, false, true);
      $('#emulator-output').textContent = `当前目标已切换为：${targetSerial}`;
    });
    list.querySelectorAll('[data-avd]').forEach((button) => button.onclick = () => startEmulator(button.dataset.avd));
    list.querySelectorAll('[data-ios-simulator]').forEach((button) => button.onclick = () => startIosSimulator(button.dataset.iosSimulator));
    list.querySelectorAll('[data-stop]').forEach((button) => button.onclick = () => stopEmulator(button.dataset.stop));
  } catch (error) { status.textContent = error.message; }
}

async function startIosSimulator(serial) {
  $('#emulator-output').textContent = '正在启动 iOS Simulator…';
  try {
    const result = await api('/api/emulators/start', { method: 'POST', body: JSON.stringify({ platform: 'ios', serial }) });
    $('#emulator-output').textContent = result.started ? `iOS Simulator 已启动。\n${result.command}` : `启动失败。\n${result.stderr || result.stdout || ''}`;
    await refreshDevices();
    await showEmulators();
  } catch (error) { $('#emulator-output').textContent = error.message; }
}

async function startEmulator(avd) {
  const coldBoot = document.querySelector(`[data-cold="${CSS.escape(avd)}"]`)?.checked || false;
  $('#emulator-output').textContent = `正在启动 ${avd}…`;
  try {
    const result = await api('/api/emulators/start', { method: 'POST', body: JSON.stringify({ avd, coldBoot }) });
    $('#emulator-output').textContent = `启动进程 PID: ${result.pid}\n${result.command}\n\nADB 设备上线后会自动显示在左侧列表。`;
    setTimeout(refreshDevices, 2000);
  } catch (error) { $('#emulator-output').textContent = error.message; }
}

async function stopEmulator(serial) {
  $('#emulator-output').textContent = `正在关闭 ${serial}…`;
  try {
    const result = await api('/api/emulators/stop', { method: 'POST', body: JSON.stringify({ serial }) });
    $('#emulator-output').textContent = `${result.stopped ? '已请求关闭模拟器。' : '关闭模拟器失败。'}\n${result.stdout || result.stderr || ''}`;
    setTimeout(refreshDevices, 1200);
  } catch (error) { $('#emulator-output').textContent = error.message; }
}

async function captureScreenshot(serial) {
  const output = $('#media-output') || $('#emulator-output');
  output.textContent = `正在获取 ${serial} 的截图…`;
  try {
    const response = await fetch(`/api/devices/${encodeURIComponent(serial)}/screenshot`, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(await readErrorMessage(response, '截图失败'));
    }
    const blob = await response.blob();
    const screenshot = { id: createUniqueId(), serial, blob, url: URL.createObjectURL(blob), size: blob.size, time: new Date() };
    state.screenshots.unshift(screenshot);
    while (state.screenshots.length > 24) URL.revokeObjectURL(state.screenshots.pop().url);
    renderScreenshotGallery();
    output.textContent = `截图已获取 · ${(blob.size / 1024).toFixed(1)} KiB · ${new Date().toLocaleTimeString()}`;
  } catch (error) { output.textContent = error.message; }
}

function renderScreenshotGallery() {
  const gallery = $('#screenshot-gallery');
  if (!state.screenshots.length) { gallery.classList.add('hidden'); return; }
  gallery.classList.remove('hidden');
  $('#screenshot-count').textContent = `${state.screenshots.length} 张`;
  $('#screenshot-grid').innerHTML = state.screenshots.map((shot) => `<article class="screenshot-card"><button type="button" class="screenshot-view" data-view-shot="${shot.id}"><img src="${shot.url}" alt="${escapeHtml(shot.serial)} 于 ${escapeHtml(shot.time.toLocaleTimeString())} 的截图"></button><footer><span class="screenshot-meta">${escapeHtml(shot.time.toLocaleTimeString())} · ${(shot.size / 1024).toFixed(0)} KiB</span><div class="screenshot-actions"><a href="${shot.url}" data-download-shot="${shot.id}" download="${escapeHtml(shot.serial)}-${shot.time.toISOString().replace(/[:.]/g, '-')}.png">下载</a><button type="button" data-edit-shot="${shot.id}">标注与对比</button><button type="button" data-remove-shot="${shot.id}">移除</button></div></footer></article>`).join('');
  $('#screenshot-grid').querySelectorAll('[data-download-shot]').forEach((link) => link.onclick = (event) => {
    if (!window.webkit?.messageHandlers?.deviceCenterDownload) return;
    const shot = state.screenshots.find((item) => item.id === link.dataset.downloadShot);
    if (!shot?.blob) return;
    event.preventDefault();
    saveBlobDownload(shot.blob, link.getAttribute('download') || 'screenshot.png');
  });
  $('#screenshot-grid').querySelectorAll('[data-remove-shot]').forEach((button) => button.onclick = () => removeScreenshot(button.dataset.removeShot));
  $('#screenshot-grid').querySelectorAll('[data-view-shot]').forEach((button) => button.onclick = () => showScreenshot(button.dataset.viewShot));
}

function removeScreenshot(id) {
  const index = state.screenshots.findIndex((shot) => shot.id === id);
  if (index < 0) return;
  URL.revokeObjectURL(state.screenshots[index].url);
  state.screenshots.splice(index, 1);
  renderScreenshotGallery();
}

function showScreenshot(id) {
  const shot = state.screenshots.find((item) => item.id === id);
  if (!shot) return;
  const image = $('#lightbox-image');
  image.onload = resetScreenshotZoom;
  image.src = shot.url;
  $('#lightbox-meta').textContent = `${shot.serial} · ${shot.time.toLocaleString()} · ${(shot.size / 1024).toFixed(1)} KiB`;
  $('#screenshot-lightbox').classList.remove('hidden');
  if (image.complete) resetScreenshotZoom();
}

function closeScreenshot() {
  finishScreenshotPan();
  $('#screenshot-lightbox').classList.add('hidden');
  const image = $('#lightbox-image');
  image.onload = null;
  image.removeAttribute('src');
  image.style.removeProperty('width');
}

let screenshotZoom = 1;
let screenshotFitWidth = 0;
function screenshotFitSize() { const image = $('#lightbox-image'); const canvas = $('#lightbox-canvas'); if (!image.naturalWidth || !image.naturalHeight) return null; const availableWidth = Math.max(1, canvas.clientWidth); const availableHeight = Math.max(1, canvas.clientHeight); const scale = Math.min(1, availableWidth / image.naturalWidth, availableHeight / image.naturalHeight); return { width: image.naturalWidth * scale, scale }; }
function updateScreenshotZoomUi() { const fit = screenshotFitSize(); const image = $('#lightbox-image'); const originalScale = fit ? 1 / fit.scale : 1; $('#lightbox-zoom').textContent = `${Math.round(screenshotZoom * 100)}%`; $('#toggle-lightbox-scale').textContent = Math.abs(screenshotZoom - originalScale) < .01 ? '适应窗口' : '1:1'; $('#toggle-lightbox-scale').title = Math.abs(screenshotZoom - originalScale) < .01 ? '缩放以适应窗口' : '按原始像素显示截图'; image.classList.toggle('zoomed', screenshotZoom > 1.01); }
function setScreenshotZoom(nextZoom, originX, originY) { const canvas = $('#lightbox-canvas'); const image = $('#lightbox-image'); if (!image.naturalWidth || !screenshotFitWidth) return; const canvasRect = canvas.getBoundingClientRect(); const oldRect = image.getBoundingClientRect(); const x = originX ?? canvas.clientWidth / 2; const y = originY ?? canvas.clientHeight / 2; const imageX = Math.min(1, Math.max(0, (x - (oldRect.left - canvasRect.left)) / oldRect.width)); const imageY = Math.min(1, Math.max(0, (y - (oldRect.top - canvasRect.top)) / oldRect.height)); screenshotZoom = Math.min(8, Math.max(.25, nextZoom)); const newWidth = screenshotFitWidth * screenshotZoom; image.style.width = `${newWidth}px`; const newRect = image.getBoundingClientRect(); canvas.scrollLeft += newRect.left - canvasRect.left + imageX * newRect.width - x; canvas.scrollTop += newRect.top - canvasRect.top + imageY * newRect.height - y; updateScreenshotZoomUi(); }
function resetScreenshotZoom() { const canvas = $('#lightbox-canvas'); const fit = screenshotFitSize(); if (!fit) return; screenshotFitWidth = fit.width; screenshotZoom = 1; $('#lightbox-image').style.width = `${screenshotFitWidth}px`; canvas.scrollLeft = 0; canvas.scrollTop = 0; updateScreenshotZoomUi(); }
let screenshotPan = null;
function beginScreenshotPan(event) { if (event.button !== 1 || $('#screenshot-lightbox').classList.contains('hidden')) return; event.preventDefault(); const canvas = $('#lightbox-canvas'); screenshotPan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: canvas.scrollLeft, top: canvas.scrollTop }; canvas.setPointerCapture(event.pointerId); canvas.classList.add('dragging'); }
function moveScreenshotPan(event) { if (!screenshotPan || event.pointerId !== screenshotPan.pointerId) return; event.preventDefault(); const canvas = $('#lightbox-canvas'); canvas.scrollLeft = screenshotPan.left - (event.clientX - screenshotPan.x); canvas.scrollTop = screenshotPan.top - (event.clientY - screenshotPan.y); }
function finishScreenshotPan(event) { if (!screenshotPan || (event && event.pointerId !== screenshotPan.pointerId)) return; const canvas = $('#lightbox-canvas'); const pointerId = screenshotPan.pointerId; screenshotPan = null; canvas.classList.remove('dragging'); if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId); }

async function showAppDebug() {
  if (isIosPhysicalDevice()) { renderDeviceCommandHome(); return; }
  $('#welcome').classList.add('hidden'); $('#device-command-home').classList.add('hidden'); $('#command-panel').classList.add('hidden'); $('#emulator-panel').classList.add('hidden'); $('#app-debug-panel').classList.remove('hidden');
  openSidebarForTab(document.querySelector('.app-debug-content:not(.hidden)')?.id.replace('app-tab-', '') || 'apps');
  applyDeviceCapabilities();
  $('#app-debug-device').textContent = state.selectedSerial ? `目标：${selectedDevice()?.model || state.selectedSerial}` : '未选择设备';
  if (state.selectedSerial && state.appsSerial !== state.selectedSerial && !state.appsLoading) await loadApps();
  renderDeepLinkHistory();
}

function selectAppTab(tab) {
  if (['incident', 'permissions', 'text-input'].includes(tab) && isIosDevice()) tab = 'apps';
  const capability = { apps: 'apps', logcat: 'logs', deeplink: 'deepLink', memory: 'hardwareInspection', preferences: 'hardwareInspection', 'text-input': 'inputText', media: 'screenshot', files: isIosDevice() ? 'sandboxFiles' : 'sharedFiles', settings: 'settings', clipboard: 'clipboard', recording: 'screenRecording', 'device-time': 'settings', 'device-actions': 'quickActions' }[tab];
  if (capability && !hasCapability(capability)) tab = 'apps';
  document.querySelectorAll('.app-tab').forEach((button) => button.classList.toggle('active', button.dataset.appTab === tab));
  document.querySelectorAll('.app-debug-content').forEach(panel => panel.classList.toggle('hidden', panel.id !== 'app-tab-' + tab));
  window.dispatchEvent(new CustomEvent('workspace-tab', {detail: tab}));
  openSidebarForTab(tab);
  if (tab === 'text-input') $('#device-input-text').focus();
  if (tab === 'incident') { updateIncidentTarget(); refreshReproduction(); }
  if (tab === 'scrcpy') refreshScrcpy(true);
  if (tab === 'apps' && state.appsSerial !== state.selectedSerial && !state.appsLoading) loadApps();
  if (tab === 'permissions') refreshAppPermissions();
  if (tab === 'deeplink') renderDeepLinkHistory();
  if (tab === 'memory') loadAppMemory();
  if (tab === 'preferences') loadPreferences();
  if (tab === 'files') showTransfer(state.selectedSerial);
  if (tab === 'settings') loadStayAwake();
  if (tab === 'clipboard') loadClipboard();
  if (tab === 'recording') watchRecording(180);
  if (tab === 'device-time') loadDeviceTime();
  if (tab === 'device-actions') loadQuickActions();
}

async function loadApps() {
  if (!state.selectedSerial || !hasCapability('apps') || selectedDevice()?.state !== 'device') { syncGlobalTargets(); return; }
  const serial = state.selectedSerial;
  state.appsLoading = true;
  $('#global-refresh-apps').disabled = true;
  const request = state.appLoadRequest = (state.appLoadRequest || 0) + 1;
  const list = $('#app-list'); const globalTarget = $('#app-target-package');
  list.innerHTML = '<div class="empty">正在读取已安装应用…</div>';
  if (globalTarget) { globalTarget.disabled = true; globalTarget.innerHTML = '<option value="">正在读取已安装应用…</option>'; }
  try {
    const apps = await api(`/api/devices/${encodeURIComponent(serial)}/apps`);
    if (serial !== state.selectedSerial || request !== state.appLoadRequest) return;
    state.apps = apps; state.appsSerial = serial;
    const appOptions = $('#app-package-options');
    if (appOptions) appOptions.innerHTML = state.apps.map((app) => `<option value="${escapeHtml(app.packageName)}"></option>`).join('');
    renderLogPackageOptions();
    renderApps();
  } catch (error) {
    if (serial !== state.selectedSerial || request !== state.appLoadRequest) return;
    state.apps = []; state.logPackage = ''; state.appsSerial = null; renderLogPackageOptions();
    list.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    if (globalTarget) globalTarget.innerHTML = '<option value="">读取应用失败，点击刷新应用重试</option>';
  } finally { if (serial === state.selectedSerial && request === state.appLoadRequest) { state.appsLoading = false; globalTarget.disabled = !state.apps.length; $('#global-refresh-apps').disabled = false; } }
}

function renderApps() {
  const query = $('#app-search').value.trim().toLowerCase();
  const apps = state.apps.filter((app) => `${app.packageName} ${app.versionName || ''}`.toLowerCase().includes(query));
  $('#app-list').innerHTML = apps.length ? apps.map((app) => `<article class="app-row"><div><strong>${escapeHtml(app.displayName || app.packageName)}</strong><small>${escapeHtml(app.packageName)} · v${escapeHtml(app.versionName || '未知')} (${escapeHtml(app.versionCode || '-')}) ${isIosDevice() ? '<span class="debuggable-badge enabled">Simulator App</span>' : `· UID ${escapeHtml(app.uid || '-')} <span class="debuggable-badge ${app.debuggable ? 'enabled' : 'disabled'}">${app.debuggable ? '可调试' : '生产包'}</span>`}\n${escapeHtml(app.apkPath || '')}</small></div><div class="app-actions"><button class="button" data-app-action="launch" data-package="${escapeHtml(app.packageName)}">启动</button><button class="button" data-app-log data-package="${escapeHtml(app.packageName)}">日志</button><button class="button" data-app-action="forceStop" data-package="${escapeHtml(app.packageName)}">停止</button><button class="button danger-button" data-app-action="uninstall" data-package="${escapeHtml(app.packageName)}">卸载</button></div></article>`).join('') : '<div class="empty">未找到匹配应用。</div>';
  $('#app-list').querySelectorAll('[data-app-action]').forEach((button) => button.onclick = () => runAppAction(button.dataset.package, button.dataset.appAction));
  $('#app-list').querySelectorAll('[data-app-log]').forEach((button) => button.onclick = () => openAppLog(button.dataset.package));
}

function renderLogPackageOptions() {
  const select = $('#log-package');
  const current = state.logPackage;
  select.innerHTML = `<option value="">${state.apps.length ? '选择目标应用' : '先刷新 APK 管理'}</option>${state.apps.map((app) => `<option value="${escapeHtml(app.packageName)}">${escapeHtml(app.packageName)}</option>`).join('')}`;
  state.logPackage = state.apps.some((app) => app.packageName === current) ? current : '';
  select.value = state.logPackage;
  const globalTarget = $('#app-target-package');
  if (globalTarget) {
    globalTarget.innerHTML = `<option value="">选择目标应用</option>${state.apps.map((app) => `<option value="${escapeHtml(app.packageName)}">${escapeHtml(app.packageName)}</option>`).join('')}`;
    globalTarget.value = state.logPackage;
    globalTarget.title = state.logPackage || '选择目标应用';
  }
  $('#deeplink-package').value = state.logPackage;
  if (typeof syncPermissionTarget === 'function') syncPermissionTarget();
}

function openAppLog(packageName) {
  state.logPackage = packageName;
  $('#log-package').value = packageName;
  $('#app-target-package').value = packageName;
  $('#deeplink-package').value = packageName;
  $('#log-scope').value = 'app';
  selectAppTab('logcat');
  if (state.logcatSource) stopLogcat();
  toggleLogcat();
}

async function runAppAction(packageName, action) {
  const serial = state.selectedSerial;
  if (!serial) return;
  const labels = { launch: '启动', forceStop: '强制停止', clearData: '清除数据', uninstall: '卸载' };
  if (['clearData', 'uninstall'].includes(action) && !confirm(`确认${labels[action]} ${packageName}？此操作可能无法恢复。`)) return;
  try {
    const result = await api(`/api/devices/${encodeURIComponent(serial)}/apps/${encodeURIComponent(packageName)}/actions`, { method: 'POST', body: JSON.stringify({ action }) });
    if (state.selectedSerial !== serial) return;
    $('#app-debug-device').textContent = result.exitCode === 0 ? `${packageName}：${labels[action]}完成` : `${packageName}：${labels[action]}失败`;
    if (action === 'uninstall' && result.exitCode === 0) await loadApps();
  } catch (error) { if (state.selectedSerial === serial) $('#app-debug-device').textContent = error.message; }
}

function deepLinkHistory() {
  try {
    const items = JSON.parse(localStorage.getItem('adb-device-center.deeplink-history') || '[]');
    return Array.isArray(items) ? items.filter((item) => item && typeof item.url === 'string') : [];
  } catch (_) { return []; }
}
function renderDeepLinkHistory() {
  $('#deeplink-history-list').innerHTML = deepLinkHistory().map((item, index) => `<div class="deeplink-history-item"><code>${escapeHtml(item.url)}</code><button class="button" data-history-index="${index}">使用</button></div>`).join('') || '<div class="empty">暂无最近链接。</div>';
  $('#deeplink-history-list').querySelectorAll('[data-history-index]').forEach((button) => button.onclick = () => {
    const item = deepLinkHistory()[Number(button.dataset.historyIndex)];
    if (!item) return;
    $('#deeplink-url').value = item.url;
    $('#deeplink-action').value = item.action || 'android.intent.action.VIEW';
    $('#deeplink-package').value = item.packageName || '';
  });
}

async function runDeepLink(event) {
  event.preventDefault();
  if (!state.selectedSerial) return;
  const request = beginTargetRequest('deeplink');
  const ios = isIosDevice();
  const body = { url: $('#deeplink-url').value.trim(), action: $('#deeplink-action').value.trim(), packageName: $('#deeplink-package').value.trim() };
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/deeplink`, { method: 'POST', signal: request.signal, body: JSON.stringify(body) });
    if (!request.current()) return;
    $('#deeplink-result').classList.remove('hidden');
    $('#deeplink-result').innerHTML = ios ? `<div class="result-grid">${resultField('状态', result.success ? '已提交到 iOS Simulator' : '打开失败')}</div><pre>${escapeHtml(result.stdout || '')}${result.stderr ? `\n[stderr]\n${escapeHtml(result.stderr)}` : ''}</pre>` : `<div class="result-grid">${resultField('状态', result.status)}${resultField('Activity', result.activity || '系统未返回')}${resultField('TotalTime', result.totalTime || '未提供')}${resultField('WaitTime', result.waitTime || '未提供')}</div><pre>${escapeHtml(result.stdout || '')}${result.stderr ? `\n[stderr]\n${escapeHtml(result.stderr)}` : ''}</pre>`;
    const history = [body, ...deepLinkHistory().filter((item) => item.url !== body.url || item.packageName !== body.packageName)].slice(0, 30);
    try { localStorage.setItem('adb-device-center.deeplink-history', JSON.stringify(history)); } catch (_) {}
    renderDeepLinkHistory();
  } catch (error) { if (request.current()) { $('#deeplink-result').classList.remove('hidden'); $('#deeplink-result').textContent = error.message; } }
}

$('#refresh-devices').onclick = refreshDevices; $('#run-command').onclick = runCommand;
$('#copy-command').onclick = async () => { try { await copyTextToClipboard($('#command-text').value); $('#command-state').textContent = '命令已复制'; } catch (_) { $('#command-text').select(); } };
$('#show-device-home').onclick = renderDeviceCommandHome; $('#show-emulators').onclick = showEmulators; $('#refresh-emulators').onclick = showEmulators;
$('#clear-screenshots').onclick = () => { state.screenshots.forEach((shot) => URL.revokeObjectURL(shot.url)); state.screenshots = []; renderScreenshotGallery(); };
$('#push-form').onsubmit = uploadFile; $('#pull-form').onsubmit = downloadFile; $('#install-form').onsubmit = installApk;
$('#open-file-browser').onclick = () => openRemoteFileBrowser(); $('#close-file-browser').onclick = () => $('#remote-file-browser').classList.add('hidden');
$('#close-lightbox').onclick = closeScreenshot;
$('#toggle-lightbox-scale').onclick = () => { const fit = screenshotFitSize(); if (!fit) return; const originalScale = 1 / fit.scale; setScreenshotZoom(Math.abs(screenshotZoom - originalScale) < .01 ? 1 : originalScale); };
$('#lightbox-canvas').addEventListener('wheel', (event) => { if ($('#screenshot-lightbox').classList.contains('hidden')) return; event.preventDefault(); const rect = $('#lightbox-canvas').getBoundingClientRect(); const factor = Math.exp(-event.deltaY * .0015); setScreenshotZoom(screenshotZoom * factor, event.clientX - rect.left, event.clientY - rect.top); }, { passive: false });
$('#lightbox-canvas').addEventListener('pointerdown', beginScreenshotPan);
$('#lightbox-canvas').addEventListener('pointermove', moveScreenshotPan);
$('#lightbox-canvas').addEventListener('pointerup', finishScreenshotPan);
$('#lightbox-canvas').addEventListener('pointercancel', finishScreenshotPan);
$('#lightbox-canvas').addEventListener('lostpointercapture', finishScreenshotPan);
$('#lightbox-canvas').addEventListener('auxclick', (event) => { if (event.button === 1) event.preventDefault(); });
$('#screenshot-lightbox').onclick = (event) => { if (event.target === $('#screenshot-lightbox')) closeScreenshot(); };
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  closeScreenshot();
  if ($('#recording-lightbox') && !$('#recording-lightbox').classList.contains('hidden')) $('#close-recording-lightbox').click();
});
// The rail and global search share the same category and feature names.
const sidebarGroups = [
  { id: 'debug', menu: 'app-debug-menu', label: '应用调试', items: [['apps', 'APK 管理'], ['play-review', 'Google Play 提审检查'], ['ipa-review', 'iOS IPA 体检'], ['apk-info', '应用详情与提取'], ['package-compare', '两份 APK 对比'], ['layout', 'UI 布局检查器'], ['foreground', '当前页面 Activity'], ['automation', '自动化测试'], ['incident', '导出问题现场'], ['logcat', '实时 Logcat'], ['crash-retrace', '崩溃与 ANR'], ['deeplink', 'Deep Link']] },
  { id: 'data', menu: 'app-data-menu', label: '应用数据', items: [['memory', '内存 PSS/RSS'], ['preferences', 'SharedPreferences'], ['databases', 'SQLite 数据库'], ['permissions', '权限与重置'], ['performance', '实时性能监测']] },
  { id: 'controls', menu: 'device-controls-menu', label: '设备操控', items: [['scrcpy', '屏幕投屏'], ['clipboard', '剪贴板'], ['media', '截图'], ['recording', '屏幕录制'], ['tuning', '系统参数快捷调节'], ['device-actions', '快捷设备操作']] },
  { id: 'system', menu: 'system-files-menu', label: '系统与文件', items: [['explorer', '文件管理器'], ['files', '文件推送与下载'], ['network', 'Wi-Fi 与网络诊断'], ['ports', 'ADB 端口转发'], ['device-time', '设备时间'], ['settings', '系统设置']] },
];
function sidebarIcon(paths) { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`; }
const navIcons = {
  apps: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M8 5l9 5',
  'play-review': 'M5 3l15 9-15 9V3z M5 3l11 12M5 21L16 9',
  'ipa-review': 'M7 3h10q2 0 2 2v14q0 2-2 2H7q-2 0-2-2V5q0-2 2-2M10 18h4M9 8l3 3 3-3',
  'apk-info': 'M4 4h16v16H4z M8 12h8m-4-4v8',
  'package-compare': 'M3 7h18l-4-4m4 14H3l4 4',
  layout: 'M3 4h18v16H3z M3 9h18M10 9v11',
  foreground: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12h8m-4-4v8',
  automation: 'M5 6h14q2 0 2 2v10H3V8q0-2 2-2M12 6V2M8 11v2m8-2v2',
  incident: 'M12 3L2 20h20z M12 9v4m0 3v.2',
  logcat: 'M3 4h18v16H3z M7 9l3 3-3 3m6 0h4',
  'crash-retrace': 'M9 3h6l1 3h3v3l-2 1v4l2 1v3h-3l-1 3H9l-1-3H5v-3l2-1v-4L5 9V6h3z M12 8v5m0 3v.2',
  deeplink: 'M10 14l4-4m-6 1l-3 3a4 4 0 005 6l4-4m2-3l3-3a4 4 0 00-5-6l-4 4',
  memory: 'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  preferences: 'M5 3h14v18H5z M9 8h6m-6 4h6m-6 4h4',
  databases: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  permissions: 'M12 2L4 5v6q0 7 8 11 8-4 8-11V5z M8 12l3 3 5-6',
  performance: 'M2 12h5l3-8 4 16 3-8h5',
  scrcpy: 'M3 10V4h18v16h-8M3 14a6 6 0 016 6M3 18a2 2 0 012 2',
  clipboard: 'M8 5H4v16h16V5h-4M8 3h8v4H8z M8 12h8m-8 4h5',
  media: 'M3 7h5l2-3h4l2 3h5v13H3z M16 13a4 4 0 11-8 0 4 4 0 018 0',
  recording: 'M3 6h12v12H3z M15 10l6-3v10l-6-3',
  tuning: 'M3 7h6m4 0h8M3 17h10m4 0h4M9 4v6m6 4v6',
  'device-actions': 'M14 2L4 14h7l-1 8 10-12h-7z',
  explorer: 'M2 5h8l2 3h10v12H2z M3 11h18',
  files: 'M7 4v16m-4-12 4-4 4 4m6 12V4m-4 12 4 4 4-4',
  network: 'M2 8q10-9 20 0M6 12q6-6 12 0m-9 4q3-3 6 0m-3 4v-.3',
  ports: 'M9 4v5m6-5v5M6 9h12v3a6 6 0 01-12 0zM12 18v4',
  'device-time': 'M21 12a9 9 0 11-18 0 9 9 0 0118 0M12 6v6l4 2',
  settings: 'M12 2l9 5v10l-9 5-9-5V7z M16 12a4 4 0 11-8 0 4 4 0 018 0',
  'center-preferences': 'M3 4h18v16H3z M3 9h18M8 9v11',
  'cert-viewer': 'M19 9a7 7 0 11-14 0 7 7 0 0114 0M8 15v7l4-3 4 3v-7M9 9l2 2 4-4',
};
function labelSidebarItem(button, key, label) {
  if (button.title === label) return;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = sidebarIcon(`<path d="${navIcons[key]}"/>`) + `<span>${label}</span>`;
}
for (const group of sidebarGroups) {
  $('#feature-pane').insertAdjacentHTML('beforeend', `
    <section class="sidebar-group" data-sidebar-group="${group.id}">
      <nav id="${group.menu}" class="app-debug-menu" aria-label="${group.label}"></nav>
    </section>`);
  for (const [tab, label] of group.items) {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.sideAppTab = tab;
    labelSidebarItem(item, tab, label);
    $('#' + group.menu).append(item);
  }
}
function openSidebarForTab(tab) {
  const local = document.querySelector(`[data-local-tool="${tab}"]`);
  if (local) {
    markWorkspaceNav('#' + local.id);
    $('#app-debug-panel h1').textContent = local.textContent.trim();
    $('#app-debug-panel .eyebrow').textContent = local.dataset.eyebrow || 'DEVELOPER TOOLS';
    return;
  }
  if (tab === 'text-input') {
    markWorkspaceNav('#show-adb-input');
    $('#app-debug-panel h1').textContent = 'ADB 输入';
    $('#app-debug-panel .eyebrow').textContent = 'ADB INPUT';
    return;
  }
  const group = sidebarGroups.find((item) => item.items.some(([name]) => name === tab));
  if (!group) return;
  $('#app-debug-panel h1').textContent = group.label;
  $('#app-debug-panel .eyebrow').textContent = { debug: 'APPLICATION TOOLS', data: 'APPLICATION DATA', controls: 'DEVICE CONTROLS', system: 'SYSTEM & FILES' }[group.id];
  markWorkspaceNav(`[data-side-app-tab="${tab}"]`);
  setTopbarBreadcrumb(group.label, $(`[data-side-app-tab="${tab}"]`).title);
}
function syncSidebarCapabilities() {
  for (const group of sidebarGroups) {
    const hidden = (isIosPhysicalDevice() && group.id !== 'controls') || !$(`#${group.menu}`).querySelector('[data-side-app-tab]:not(.hidden)');
    $(`#${group.menu}`).closest('.sidebar-group').classList.toggle('hidden', hidden);
  }
}
$('#refresh-apps').onclick = loadApps; $('#app-search').oninput = renderApps;

function applyDeviceCapabilities() {
  renderMirrorAvailability();
  $('[data-side-app-tab="incident"]').classList.toggle('hidden', isIosDevice());
  $('#android-package-panel')?.classList.toggle('hidden', isIosDevice());
  $('[data-side-app-tab="permissions"]').classList.toggle('hidden', isIosDevice());
  $('[data-side-app-tab="databases"]')?.classList.toggle('hidden', isIosDevice());
  if (typeof syncPermissionTarget === 'function') syncPermissionTarget();
  $('#log-reproduction')?.classList.toggle('hidden', isIosDevice());
  const capabilities = selectedDevice()?.capabilities || {};
  const mapping = { apps: 'apps', logcat: 'logs', deeplink: 'deepLink', memory: 'hardwareInspection', preferences: 'hardwareInspection', databases: 'hardwareInspection', 'text-input': 'inputText', clipboard: 'clipboard', media: 'screenshot', recording: 'screenRecording', 'device-actions': 'quickActions', files: isIosDevice() ? 'sandboxFiles' : 'sharedFiles', 'device-time': 'settings', settings: 'settings' };
  document.querySelectorAll('[data-side-app-tab]').forEach((button) => {
    if (button.dataset.sideAppTab === 'scrcpy') return;
    if (isIosPhysicalDevice() && button.closest('#device-controls-menu')) {
      button.classList.add('hidden');
      return;
    }
    if (['incident', 'permissions', 'databases'].includes(button.dataset.sideAppTab)) return;
    if (button.dataset.sideAppTab === 'text-input') {
      button.classList.toggle('hidden', isIosDevice() || !hasCapability('inputText'));
      return;
    }
    if (document.getElementById("app-tab-" + button.dataset.sideAppTab)?.classList.contains("bench")) { button.classList.toggle("hidden", isIosDevice()); return; }
    const capability = mapping[button.dataset.sideAppTab];
    button.classList.toggle('hidden', Boolean(capability) && capabilities[capability] === false);
  });
  syncSidebarCapabilities();
  const appsNav = $('[data-side-app-tab="apps"]');
  const logsNav = $('[data-side-app-tab="logcat"]');
  const filesNav = $('[data-side-app-tab="files"]');
  if (appsNav) labelSidebarItem(appsNav, 'apps', isIosDevice() ? '应用管理' : 'APK 管理');
  if (logsNav) labelSidebarItem(logsNav, 'logcat', isIosDevice() ? '实时日志' : '实时 Logcat');
  if (filesNav) labelSidebarItem(filesNav, 'files', isIosDevice() ? '应用沙盒与安装' : '文件推送与下载');
  window.dispatchEvent(new Event('workspace-capabilities'));
  $('#show-device-home').lastChild.textContent = isIosDevice() ? '设备信息' : '硬件检测';
  const actionLabel = $('#deeplink-action')?.closest('label');
  if (actionLabel) actionLabel.classList.toggle('hidden', isIosDevice());
  if ($('#deeplink-package')) $('#deeplink-package').closest('label').classList.toggle('hidden', isIosDevice());
  const crashOption = $('#log-scope option[value="crash"]');
  if (crashOption) crashOption.disabled = isIosDevice();
  if (isIosDevice() && $('#log-scope').value === 'crash') $('#log-scope').value = 'all';
  if ($('#log-view-recovery')) $('#log-view-recovery').classList.toggle('hidden', !hasCapability('crashRecovery'));
  if ($('#recover-crashes')) $('#recover-crashes').classList.toggle('hidden', !hasCapability('crashRecovery'));
  if ($('#crash-limit')) $('#crash-limit').classList.toggle('hidden', !hasCapability('crashRecovery'));
  if ($('#snapshot-logcat')) $('#snapshot-logcat').classList.toggle('hidden', isIosDevice());
}
$('#app-debug-panel').insertAdjacentHTML('beforeend', '<section id="app-tab-memory" class="app-debug-content hidden"><div class="app-toolbar"><button id="refresh-memory" class="button">刷新内存</button><span>按当前所选应用读取 PSS/RSS</span></div><div id="memory-output" class="empty">请选择应用。</div></section><section id="app-tab-preferences" class="app-debug-content hidden"><div class="app-toolbar"><select id="preferences-package"><option value="">选择目标应用</option></select><button id="refresh-preferences" class="button">读取 Preferences</button></div><div id="preferences-output" class="empty">请选择应用后读取。</div><div id="preferences-detail" class="deeplink-result hidden"></div></section><section id="app-tab-text-input" class="app-debug-content hidden"><p class="description">先点选手机上的输入框，再按回车或点击「发送文本」。输入中文或 Emoji 需在手机上切换到 ADB Keyboard。</p><form id="text-input-form" class="deeplink-form" autocomplete="off"><label>发送到当前焦点输入框<input id="device-input-text" maxlength="4000" spellcheck="false" placeholder="输入需要发送到设备的文本" required /></label><button class="button primary" type="submit">发送文本</button></form><div id="text-input-output" role="status">请选择 Android 设备。</div></section><section id="app-tab-media" class="app-debug-content hidden"><div class="app-toolbar"><button id="capture-device-screenshot" class="button primary">获取截图</button><span id="media-output">当前设备截图会保存在本页历史中。</span></div></section><section id="app-tab-files" class="app-debug-content hidden"></section>');
$('#text-input-output').insertAdjacentHTML('afterend', '<section class="quick-text-presets"><div class="quick-text-presets-head"><strong>快捷选择</strong></div><div id="quick-text-grid" class="quick-text-grid"></div></section>');
$('#app-debug-panel').insertAdjacentHTML('beforeend', '<section id="app-tab-settings" class="app-debug-content hidden"><div class="settings-toolbar"><label>目标应用<select id="settings-package"><option value="">选择目标应用</option></select></label><span>应用详情和通知设置会使用此应用；其余入口直接打开系统页面。</span></div><div class="settings-grid"><button class="settings-card" data-system-setting="app"><b>▣ 应用详情</b><small>权限、存储、网络与强制停止</small></button><button class="settings-card" data-system-setting="notifications"><b>◉ 通知设置</b><small>通知权限、渠道与提示方式</small></button><button class="settings-card" data-system-setting="location"><b>⌖ 定位设置</b><small>系统定位服务开关</small></button><button class="settings-card" data-system-setting="battery"><b>ϟ 电池优化</b><small>后台运行与省电策略</small></button><button class="settings-card" data-system-setting="developer"><b>⌘ 开发者选项</b><small>USB 调试与开发者功能</small></button></div><pre id="settings-output">选择入口后将在设备上打开对应系统设置。</pre></section>');
$('#app-tab-settings .settings-grid').insertAdjacentHTML('beforeend', '<button class="settings-card" data-system-setting="display"><b>☀ 显示设置</b><small>亮度、深色模式、休眠与显示缩放</small></button><button class="settings-card" data-system-setting="accessibility"><b>♿ 无障碍</b><small>无障碍服务、字体和动画缩放</small></button><button class="settings-card" data-system-setting="input"><b>⌨ 输入法</b><small>默认键盘与输入法管理</small></button><button class="settings-card" data-system-setting="storage"><b>▤ 存储设置</b><small>设备存储空间与清理入口</small></button>');
$('#app-tab-settings').insertAdjacentHTML('beforeend', '<section class="stay-awake-card"><div><strong>充电时屏幕常亮</strong><small>开发调试时保持屏幕点亮；断开充电后恢复系统正常熄屏策略。</small></div><div class="stay-awake-controls"><select id="stay-awake-mode"><option value="off">关闭</option><option value="usbAc">USB / AC 充电时常亮</option><option value="any">任意充电方式时常亮</option></select><button id="apply-stay-awake" class="button primary">应用</button><button id="refresh-stay-awake" class="button" title="重新读取设备当前设置">刷新</button></div><span id="stay-awake-status">尚未读取当前状态</span></section>');
$('#app-debug-panel').insertAdjacentHTML('beforeend', '<section id="app-tab-clipboard" class="app-debug-content hidden"><div class="tool-head"><strong>设备剪贴板</strong><span>真机可能受 Android 版本或厂商权限限制；模拟器通常可读写。</span></div><textarea id="clipboard-text" class="tool-textarea" placeholder="读取后显示设备剪贴板内容；也可输入文本后写入设备。"></textarea><div class="app-toolbar"><button id="read-clipboard" class="button">读取剪贴板</button><button id="write-clipboard" class="button primary">写入设备</button><span id="clipboard-status"></span></div></section><section id="app-tab-recording" class="app-debug-content hidden"><div class="tool-head"><strong>屏幕录制</strong><span>10 秒和 30 秒会自动完成；手动模式最长 180 秒，点击停止后自动导出 MP4。</span></div><div class="app-toolbar"><select id="recording-mode"><option value="10">录制 10 秒</option><option value="30">录制 30 秒</option><option value="manual">手动停止（最长 180 秒）</option></select><button id="start-recording" class="button primary">开始录制</button><button id="stop-recording" class="button danger-button">停止并导出</button><button id="refresh-recording" class="button">刷新状态</button><a id="download-recording" class="button hidden" download="screen-recording.mp4">下载 MP4</a><span id="recording-elapsed" class="recording-elapsed hidden" aria-live="off">已录制 00:00 / 00:10</span></div><pre id="recording-status">尚未开始录制。</pre><section id="recording-preview-wrap" class="recording-preview hidden"><div><strong>录制预览</strong><span>点击播放查看录制内容</span></div><video id="recording-preview" controls playsinline preload="metadata"></video></section></section><section id="app-tab-device-time" class="app-debug-content hidden"><div class="tool-head"><strong>设备时间</strong><span>真机仅允许查看；模拟器可修改自动时间、时区和当前时间。</span></div><div id="device-time-output" class="result-grid"></div><div class="time-controls"><label><input id="auto-time" type="checkbox" /> 自动时间</label><button id="apply-auto-time" class="button">应用自动时间</button><label>时区<input id="device-timezone" placeholder="Asia/Shanghai" /></label><button id="apply-timezone" class="button">设置时区</button><label>模拟器时间<input id="manual-device-time" type="datetime-local" step="1" /></label><button id="apply-manual-time" class="button primary">设置时间</button></div><pre id="device-time-status">尚未读取。</pre></section>');
$('#app-debug-panel').insertAdjacentHTML('beforeend', '<section id="app-tab-device-actions" class="app-debug-content hidden"><div class="tool-head"><strong>快捷设备操作</strong><span id="quick-actions-note">正在读取设备能力…</span></div><div class="quick-actions-grid"><section class="quick-action"><strong>媒体音量</strong><div><input id="quick-volume" type="range" min="0" max="25" value="0" /><output id="quick-volume-value">0</output></div></section><section class="quick-action"><strong>屏幕</strong><div><button class="button" data-quick-action="wake">亮屏</button><button class="button" data-quick-action="sleep">熄屏</button></div></section><section class="quick-action"><strong>屏幕旋转</strong><div class="quick-rotate"><button class="button" data-rotation="auto">自动</button><button class="button" data-rotation="portrait">竖屏</button><button class="button" data-rotation="landscape">横屏</button></div></section><section id="emulator-telephony" class="quick-action hidden"><strong>模拟电话与短信</strong><input id="quick-phone" value="15555215554" inputmode="tel" placeholder="来电/短信发送方号码" /><input id="quick-sms" placeholder="短信内容" /><div><button class="button" data-quick-action="emulatorCall">模拟来电</button><button class="button" data-quick-action="emulatorSms">发送短信</button></div><span id="emulator-telephony-status" class="quick-action-status">仅 Android 模拟器可用。</span></section></div><pre id="quick-actions-output">选择设备后可操作。</pre></section>');
$('#recording-preview-wrap').className = 'recording-gallery hidden';
$('#recording-preview-wrap').innerHTML = '<div class="recording-gallery-head"><div><strong>录制历史</strong><span>点击首帧播放</span></div><button id="clear-recordings" class="button danger-button">清除全部</button></div><div id="recording-grid" class="recording-grid"></div>';
document.body.insertAdjacentHTML('beforeend', '<div id="recording-lightbox" class="recording-lightbox hidden" role="dialog" aria-modal="true"><div><button id="close-recording-lightbox" class="button">关闭</button><video id="recording-lightbox-video" controls playsinline></video></div></div>');
$('#app-tab-media').append($('#screenshot-gallery')); $('#app-tab-files').append($('#transfer-panel'));
$('#refresh-memory').onclick = loadAppMemory;
$('#preferences-package').remove();
$('#refresh-preferences').onclick = loadPreferences;
$('#capture-device-screenshot').onclick = () => { if (state.selectedSerial) captureScreenshot(state.selectedSerial); };
$('#app-tab-settings').querySelector('.settings-toolbar').remove();
function stayAwakeMode(mask) { return ({ 0: '关闭', 3: 'USB / AC 充电时常亮', 7: '任意充电方式时常亮' })[mask] || (mask == null ? '设备未返回该设置' : `自定义掩码：${mask}`); }
async function loadStayAwake() {
  const output = $('#stay-awake-status');
  if (!state.selectedSerial) { output.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('stay-awake');
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/stay-awake`, { signal: request.signal });
    if (!request.current()) return;
    output.textContent = result.success ? `当前：${stayAwakeMode(result.mask)}` : (result.stderr || '该设备不支持读取此设置');
    if ([0, 3, 7].includes(result.mask)) $('#stay-awake-mode').value = result.mask === 0 ? 'off' : result.mask === 3 ? 'usbAc' : 'any';
  } catch (error) { if (request.current()) output.textContent = error.message; }
}
$('#refresh-stay-awake').onclick = loadStayAwake;
$('#apply-stay-awake').onclick = async () => {
  const output = $('#stay-awake-status');
  if (!state.selectedSerial) { output.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('stay-awake');
  const button = $('#apply-stay-awake'); button.disabled = true;
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/stay-awake`, { method: 'POST', signal: request.signal, body: JSON.stringify({ mode: $('#stay-awake-mode').value }) });
    if (!request.current()) return;
    output.textContent = result.success ? `已应用：${stayAwakeMode(result.mask)}${result.fallback ? '（兼容回退：无法细分充电类型）' : ''}` : (result.stderr || '设备拒绝写入该设置');
  } catch (error) { if (request.current()) output.textContent = error.message; }
  finally { button.disabled = false; }
};
$('#app-target-package').onchange = () => {
  state.logPackage = $('#app-target-package').value;
  $('#app-target-package').title = state.logPackage || '选择目标应用';
  $('#log-package').value = state.logPackage; $('#deeplink-package').value = state.logPackage;
  $('#preferences-detail').classList.add('hidden');
  if (typeof syncPermissionTarget === 'function') syncPermissionTarget();
  if (state.logcatSource) { stopLogcat('目标应用已切换'); if (state.logPackage) toggleLogcat(); }
  if (!$('#app-debug-panel').classList.contains('hidden')) {
    if (!$('#app-tab-files').classList.contains('hidden')) showTransfer(state.selectedSerial);
    if (!$('#app-tab-memory').classList.contains('hidden')) loadAppMemory();
    if (!$('#app-tab-preferences').classList.contains('hidden')) loadPreferences();
  }
};
$('#global-device').onchange = (event) => {
  const picker = event.currentTarget;
  const value = picker.value;
  picker.value = state.selectedSerial || '';
  if (value === '@connections') return showConnections();
  if (value === '@emulators') return showEmulators();
  if (value === '@profiles') return $('[data-local-tool=device-profiles]').click();
  if (value) chooseConnection(value, false, true);
};
$('#welcome-connect').onclick = () => showConnections();
$('#welcome-emulators').onclick = showEmulators;
$('#global-refresh-apps').onclick = loadApps;
$('#deeplink-package').readOnly = true;
async function loadClipboard() {
  const status = $('#clipboard-status');
  if (!state.selectedSerial) { status.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('clipboard');
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/clipboard`, { signal: request.signal });
    if (!request.current()) return;
    if (result.success) { $('#clipboard-text').value = result.text; status.textContent = result.text ? '已读取设备剪贴板。' : '设备剪贴板为空。'; }
    else status.textContent = `此设备不支持 ADB 剪贴板读写：${result.stderr || result.note}`;
  } catch (error) { if (request.current()) status.textContent = error.message; }
}
$('#read-clipboard').onclick = loadClipboard;
$('#write-clipboard').onclick = async () => {
  const status = $('#clipboard-status');
  if (!state.selectedSerial) { status.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('clipboard');
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/clipboard`, { method: 'POST', signal: request.signal, body: JSON.stringify({ text: $('#clipboard-text').value }) });
    if (!request.current()) return;
    status.textContent = result.success ? '已写入设备剪贴板。' : (result.stderr || result.note);
  } catch (error) { if (request.current()) status.textContent = error.message; }
};
function renderRecordings() { const wrap = $('#recording-preview-wrap'); const grid = $('#recording-grid'); const recordings = state.recordings.filter((item) => item.serial === state.selectedSerial); wrap.classList.toggle('hidden', !recordings.length); grid.innerHTML = recordings.map((item) => `<article class="recording-tile" data-recording-id="${escapeHtml(item.id)}"><button class="recording-open" data-recording-url="${escapeHtml(item.url)}" title="播放录制"><video muted playsinline preload="metadata" src="${escapeHtml(item.url)}"></video><i class="recording-play" aria-hidden="true">▶</i></button><div class="recording-tile-meta"><span>${escapeHtml(item.label)}</span><button class="recording-delete" title="删除录制" aria-label="删除录制">⌫</button></div></article>`).join(''); grid.querySelectorAll('.recording-open').forEach((button) => button.onclick = () => { const video = $('#recording-lightbox-video'); video.src = button.dataset.recordingUrl; $('#recording-lightbox').classList.remove('hidden'); video.play().catch(() => {}); }); grid.querySelectorAll('.recording-delete').forEach((button) => button.onclick = () => deleteRecording(button.closest('.recording-tile').dataset.recordingId)); grid.querySelectorAll('video').forEach((video) => video.onloadedmetadata = () => { video.currentTime = Math.min(.1, video.duration || 0); }); }
async function deleteRecording(recordingId) { const item = state.recordings.find((recording) => recording.id === recordingId && recording.serial === state.selectedSerial); if (!item || !confirm('确认删除这段录制？此操作无法恢复。')) return; try { const result = await api(`/api/devices/${encodeURIComponent(item.serial)}/screen-recording/${encodeURIComponent(recordingId)}`, { method: 'DELETE' }); if (!result.deleted) throw new Error('录制文件不存在或已被删除'); state.recordings = state.recordings.filter((recording) => recording !== item); renderRecordings(); await refreshRecording(); } catch (error) { $('#recording-status').textContent = `删除失败：${error.message}`; } }
async function clearRecordings() { const serial = state.selectedSerial; const count = state.recordings.filter((item) => item.serial === serial).length; if (!serial || !count || !confirm(`确认清除全部 ${count} 段录制？此操作无法恢复。`)) return; try { await api(`/api/devices/${encodeURIComponent(serial)}/screen-recording/history`, { method: 'DELETE' }); state.recordings = state.recordings.filter((item) => item.serial !== serial); renderRecordings(); await refreshRecording(); } catch (error) { $('#recording-status').textContent = `清除失败：${error.message}`; } }
$('#clear-recordings').onclick = clearRecordings;
let recordingClockTimer = null;
let recordingClock = null;
function formatRecordingTime(milliseconds) { const seconds = Math.max(0, Math.floor(milliseconds / 1000)); return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; }
function renderRecordingClock() { const clock = $('#recording-elapsed'); if (!recordingClock) { clock.classList.add('hidden'); return; } const runningMs = recordingClock.state === 'recording' ? Date.now() - recordingClock.syncedAt : 0; const elapsedMs = Math.min(recordingClock.elapsedMs + runningMs, recordingClock.limitSeconds * 1000); clock.textContent = `已录制 ${formatRecordingTime(elapsedMs)} / ${formatRecordingTime(recordingClock.limitSeconds * 1000)}`; clock.classList.toggle('finalizing', recordingClock.state !== 'recording'); clock.classList.remove('hidden'); }
function syncRecordingClock(result) { clearInterval(recordingClockTimer); if (!result || result.state === 'idle' || !Number.isFinite(result.limitSeconds)) { recordingClock = null; renderRecordingClock(); return; } recordingClock = { state: result.state, elapsedMs: Number(result.elapsedMs) || 0, limitSeconds: result.limitSeconds, syncedAt: Date.now() }; renderRecordingClock(); if (result.state === 'recording') recordingClockTimer = setInterval(renderRecordingClock, 250); }
async function refreshRecording() {
  const output = $('#recording-status');
  if (!state.selectedSerial) { output.textContent = '请先选择设备。'; syncRecordingClock(null); return null; }
  const serial = state.selectedSerial;
  try {
    const result = await api(`/api/devices/${encodeURIComponent(serial)}/screen-recording`);
    if (state.selectedSerial !== serial) return null;
    syncRecordingClock(result);
    output.textContent = ({ idle: '尚未开始录制。', recording: '正在录制…', finalizing: '录制已结束，正在导出 MP4…', ready: '录制完成，可下载 MP4。', error: `导出失败：${result.error}` })[result.state] || result.state;
    const download = $('#download-recording');
    download.classList.toggle('hidden', result.state !== 'ready');
    if (result.downloadUrl) {
      download.href = result.downloadUrl;
      if (!state.recordings.some((item) => item.url === result.downloadUrl)) {
        state.recordings.unshift({ id: result.recordingId, serial, url: result.downloadUrl, label: `${result.mode === 'manual' ? '手动录制' : `${result.mode} 秒录制`} · ${new Date().toLocaleTimeString()}` });
        renderRecordings();
      }
    }
    return result;
  } catch (error) { if (state.selectedSerial === serial) output.textContent = error.message; return null; }
}

// Keep polling until the recording leaves recording/finalizing, so auto modes
// finish in the UI even when device-side export takes longer than expected.
let recordingWatchTimer = null;
let recordingWatchToken = 0;
function stopRecordingWatch() {
  recordingWatchToken += 1;
  clearTimeout(recordingWatchTimer);
  recordingWatchTimer = null;
}
function watchRecording(seconds) {
  stopRecordingWatch();
  const token = recordingWatchToken;
  const serial = state.selectedSerial;
  if (!serial) { syncRecordingClock(null); return; }
  const deadline = Date.now() + (seconds + 25) * 1000;
  const tick = async () => {
    if (token !== recordingWatchToken || state.selectedSerial !== serial) return;
    if (document.hidden) {
      if (Date.now() <= deadline) recordingWatchTimer = setTimeout(tick, 2000);
      return;
    }
    const result = await refreshRecording();
    if (token !== recordingWatchToken || state.selectedSerial !== serial) return;
    if (!result || (result.state !== 'recording' && result.state !== 'finalizing')) return;
    if (Date.now() > deadline) return;
    recordingWatchTimer = setTimeout(tick, 2000);
  };
  tick();
}
onTargetChange(() => {
  stopRecordingWatch();
  syncRecordingClock(null);
  if ($('#clipboard-text')) $('#clipboard-text').value = '';
});
$('#close-recording-lightbox').onclick = () => { const video = $('#recording-lightbox-video'); video.pause(); video.removeAttribute('src'); video.load(); $('#recording-lightbox').classList.add('hidden'); };
$('#recording-lightbox').onclick = (event) => { if (event.target === $('#recording-lightbox')) $('#close-recording-lightbox').click(); };
$('#refresh-recording').onclick = refreshRecording;
$('#start-recording').onclick = async () => { if (!state.selectedSerial) return; const mode = $('#recording-mode').value; try { const result = await api(`/api/devices/${encodeURIComponent(state.selectedSerial)}/screen-recording`, { method: 'POST', body: JSON.stringify({ mode }) }); syncRecordingClock(result); watchRecording(Number(mode) || 180); } catch (error) { $('#recording-status').textContent = error.message; } };
$('#stop-recording').onclick = async () => { if (!state.selectedSerial) return; try { await api(`/api/devices/${encodeURIComponent(state.selectedSerial)}/screen-recording`, { method: 'DELETE' }); $('#recording-status').textContent = '正在停止并导出 MP4…'; watchRecording(30); } catch (error) { $('#recording-status').textContent = error.message; } };
async function loadDeviceTime() {
  const output = $('#device-time-status');
  if (!state.selectedSerial) { output.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('device-time');
  try {
    const item = await api(`/api/devices/${encodeURIComponent(request.serial)}/device-time`, { signal: request.signal });
    if (!request.current()) return;
    $('#device-time-output').innerHTML = `${resultField('当前时间', item.current)}${resultField('时区', item.timezone || '未提供')}${resultField('自动时间', item.autoTime ? '开启' : '关闭')}${resultField('自动时区', item.autoTimezone ? '开启' : '关闭')}${resultField('修改权限', item.isEmulator ? '模拟器：可修改' : '真机：只读')}`;
    $('#auto-time').checked = item.autoTime;
    $('#device-timezone').value = item.timezone || '';
    output.textContent = item.isEmulator ? '模拟器可修改时间设置。' : '为避免影响真实设备，真机只提供时间查看。';
    document.querySelectorAll('.time-controls button, .time-controls input').forEach((control) => control.disabled = !item.isEmulator);
  } catch (error) { if (request.current()) output.textContent = error.message; }
}
async function updateDeviceTime(body) {
  if (!state.selectedSerial) return;
  const request = beginTargetRequest('device-time');
  try {
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/device-time`, { method: 'POST', signal: request.signal, body: JSON.stringify(body) });
    if (!request.current()) return;
    $('#device-time-status').textContent = result.success ? '已应用设备时间设置。' : (result.stderr || '设置失败');
    loadDeviceTime();
  } catch (error) { if (request.current()) $('#device-time-status').textContent = error.message; }
}
async function loadQuickActions() {
  const note = $('#quick-actions-note');
  if (!state.selectedSerial) { note.textContent = '请先选择设备。'; return; }
  const request = beginTargetRequest('quick-actions');
  try {
    const item = await api(`/api/devices/${encodeURIComponent(request.serial)}/quick-actions`, { signal: request.signal });
    if (!request.current()) return;
    $('#quick-volume').max = item.maxVolume;
    $('#quick-volume').value = item.volume;
    $('#quick-volume-value').textContent = `${item.volume} / ${item.maxVolume}`;
    $('#emulator-telephony').classList.toggle('hidden', !item.isEmulator);
    note.textContent = item.isEmulator ? '模拟器：支持模拟电话与短信。' : '真机：音量、屏幕与旋转可用；模拟电话与短信仅限模拟器。';
  } catch (error) { if (request.current()) note.textContent = error.message; }
}
async function runQuickAction(action, extra = {}) {
  if (!state.selectedSerial) return;
  const serial = state.selectedSerial;
  const output = $('#quick-actions-output');
  const telephonyStatus = $('#emulator-telephony-status');
  output.textContent = '正在执行…';
  if (telephonyStatus && ['emulatorCall', 'emulatorSms'].includes(action)) telephonyStatus.textContent = '正在提交到模拟器…';
  try {
    const result = await api(`/api/devices/${encodeURIComponent(serial)}/quick-actions`, { method: 'POST', body: JSON.stringify({ action, ...extra }) });
    if (state.selectedSerial !== serial) return;
    output.textContent = result.success ? `操作完成\n${result.stdout || ''}` : `操作失败\n${result.stderr || result.stdout || ''}`;
    if (telephonyStatus && ['emulatorCall', 'emulatorSms'].includes(action)) telephonyStatus.textContent = result.success ? (action === 'emulatorCall' ? `已向模拟器发起来自 ${extra.number} 的来电。` : `短信已提交到模拟器：${extra.number}`) : `提交失败：${result.stderr || result.stdout || '模拟器拒绝请求'}`;
    if (result.success && ['volume', 'rotation'].includes(action)) loadQuickActions();
  } catch (error) {
    if (state.selectedSerial !== serial) return;
    output.textContent = error.message;
    if (telephonyStatus && ['emulatorCall', 'emulatorSms'].includes(action)) telephonyStatus.textContent = `提交失败：${error.message}`;
  }
}
$('#quick-volume').oninput = () => { $('#quick-volume-value').textContent = $('#quick-volume').value; };
$('#quick-volume').onchange = () => runQuickAction('volume', { value: Number($('#quick-volume').value) });
$('#app-tab-device-actions').querySelectorAll('[data-quick-action]').forEach((button) => button.onclick = () => runQuickAction(button.dataset.quickAction, button.dataset.quickAction === 'emulatorSms' ? { number: $('#quick-phone').value.trim(), message: $('#quick-sms').value } : button.dataset.quickAction === 'emulatorCall' ? { number: $('#quick-phone').value.trim() } : {}));
$('#app-tab-device-actions').querySelectorAll('[data-rotation]').forEach((button) => button.onclick = () => runQuickAction('rotation', { mode: button.dataset.rotation }));
$('#apply-auto-time').onclick = () => updateDeviceTime({ action: 'auto', enabled: $('#auto-time').checked });
$('#apply-timezone').onclick = () => updateDeviceTime({ action: 'timezone', timezone: $('#device-timezone').value.trim() });
function formatManualDeviceTime(value) {
  const digits = String(value || '').replace(/[-:T]/g, '');
  if (/^\d{12}$/.test(digits)) return `${digits.slice(0, 8)}.${digits.slice(8)}00`;
  if (/^\d{14}$/.test(digits)) return `${digits.slice(0, 8)}.${digits.slice(8)}`;
  return '';
}
$('#apply-manual-time').onclick = () => {
  const formatted = formatManualDeviceTime($('#manual-device-time').value);
  if (!formatted) { $('#device-time-status').textContent = '请选择时间。'; return; }
  updateDeviceTime({ action: 'manual', value: formatted });
};
$('#app-tab-settings .settings-grid').insertAdjacentHTML('beforeend', '<button class="settings-card" data-system-setting="advertisingId"><b>◎ 广告 ID 设置</b><small>跳转 Google 广告设置（GAID），无需安装辅助 App</small></button>');
$('#app-tab-settings').querySelectorAll('[data-system-setting]').forEach((button) => button.onclick = async () => {
  const output = $('#settings-output'); const target = button.dataset.systemSetting; const packageName = state.logPackage;
  const serial = state.selectedSerial;
  if (!serial) { output.textContent = '请先在左侧选择设备。'; return; }
  if (['app', 'notifications', 'permissions'].includes(target) && !packageName) { output.textContent = '请先在页面顶部选择目标应用，再打开应用相关设置。'; return; }
  button.disabled = true;
  output.textContent = '正在打开设备系统设置…';
  try {
    const result = await api('/api/settings-open', { method: 'POST', body: JSON.stringify({ serial, target, packageName }) });
    output.textContent = result.success ? `设备：${serial}\n${result.message || `已打开${button.querySelector('b').textContent.replace(/^\S+\s/, '')}。`}\n${result.stdout || ''}` : (result.stderr || '打开失败');
    if (!result.success) output.textContent += result.command ? `\n\n${result.command}` : '';
  } catch (error) { output.textContent = error.message; }
  finally { button.disabled = false; }
});
document.querySelectorAll('.app-tab').forEach((button) => button.onclick = () => selectAppTab(button.dataset.appTab));
document.querySelectorAll('[data-side-app-tab]').forEach((button) => button.onclick = () => { if (button.dataset.sideAppTab === 'package-compare') { openApkComparison(); return; } if (button.dataset.sideAppTab === 'files') { openFilePush(); return; } showAppDebug(); selectAppTab(button.dataset.sideAppTab); });
$('#toggle-logcat').onclick = toggleLogcat; $('#clear-logcat').onclick = () => { state.logLines = []; state.logDropped = 0; renderLogcat(); }; $('#log-search').oninput = renderLogcat; $('#log-level').onchange = renderLogcat;
const logControlHints = {
  '#toggle-logcat': '开始或停止接收实时 Logcat。停止只断开网页接收，不会清除设备中的历史日志。',
  '#clear-logcat': '只清空当前网页内已接收的实时日志，不执行 adb logcat -c，也不会删除设备日志。',
  '#log-scope': '选择日志范围：当前应用按 PID 过滤；Flutter 聚焦显示 Flutter/Dart 特征；崩溃模式只显示致命问题；全部设备不过滤。',
  '#log-package': '选择需要按 PID 精确过滤的应用。应用重启后会自动重新识别 PID；崩溃恢复也用它查询历史退出原因。',
  '#log-level': '网页端按级别二次过滤：仅错误显示 E/F；警告及以上显示 W/E/F；信息及以上隐藏 Debug 与 Verbose。',
  '#log-search': '搜索当前已接收或当前诊断中显示的 Tag、内容和 PID，不会改变设备端的采集范围。',
  '#log-status': '显示当前日志范围、目标应用 PID、接收行数或崩溃恢复任务状态。',
};
Object.entries(logControlHints).forEach(([selector, hint]) => { $(selector).title = hint; });
const crashRecoveryButton = document.createElement('button');
crashRecoveryButton.id = 'recover-crashes'; crashRecoveryButton.className = 'button'; crashRecoveryButton.textContent = '崩溃恢复';
crashRecoveryButton.title = '读取设备仍保留的历史 Logcat，并生成 Java、Native、ANR、OOM 与退出原因诊断。';
const crashLimit = document.createElement('input'); crashLimit.id = 'crash-limit'; crashLimit.type = 'number'; crashLimit.min = '100'; crashLimit.max = '10000'; crashLimit.value = '1000'; crashLimit.title = '崩溃恢复读取的最近日志行数，默认 1000，允许范围 100 到 10000。数值越大，越可能保留故障前因，但读取更慢。';
const recoveryOutput = document.createElement('section'); recoveryOutput.id = 'log-recovery-output'; recoveryOutput.className = 'log-recovery-output hidden';
const logViews = document.createElement('div'); logViews.className = 'log-views';
logViews.innerHTML = '<button id="log-view-live" class="log-view active" type="button" title="持续接收当前设备或所选应用的新日志，用于复现问题时观察运行过程。">实时日志</button><button id="log-view-recovery" class="log-view" type="button" title="读取设备当前仍保留的历史 Logcat，并按崩溃、ANR、Native 线索生成诊断结果。">崩溃恢复</button>';
$('.app-tabs').style.display = 'none';
$('#logcat-list').before(logViews); $('#logcat-list').after(recoveryOutput);
$('#clear-logcat').after(crashLimit); crashLimit.after(crashRecoveryButton); crashRecoveryButton.onclick = recoverCrashes;
$('#log-view-live').onclick = () => selectLogView('live'); $('#log-view-recovery').onclick = () => selectLogView('recovery');
selectLogView('live');
$('#log-package').onchange = () => { state.logPackage = $('#log-package').value; if (state.logcatSource) { stopLogcat('过滤条件已更新'); toggleLogcat(); } };
$('#log-scope').onchange = () => { if (state.logcatSource) { stopLogcat('过滤条件已更新'); toggleLogcat(); } };
const logToolbar = $('#app-tab-logcat .log-toolbar');
const logMarkButton = document.createElement('button');
logMarkButton.id = 'mark-logcat'; logMarkButton.className = 'button'; logMarkButton.type = 'button'; logMarkButton.textContent = '标记'; logMarkButton.title = '插入带备注的时间标记，便于在导出日志中定位复现步骤。';
const logSnapshotButton = document.createElement('button');
logSnapshotButton.id = 'snapshot-logcat'; logSnapshotButton.className = 'button'; logSnapshotButton.type = 'button'; logSnapshotButton.textContent = '问题快照'; logSnapshotButton.title = '导出设备当前的原始 Logcat、前台窗口、目标进程、内存和网页已接收的实时日志。';
const flutterNoiseToggle = document.createElement('label');
flutterNoiseToggle.className = 'log-check'; flutterNoiseToggle.title = '仅 Flutter 聚焦范围生效。排除常见渲染和系统服务噪声，不会删除设备中的任何日志。'; flutterNoiseToggle.innerHTML = '<input id="flutter-noise-reduction" type="checkbox" checked />降噪';
const logSubstatus = document.createElement('div');
logSubstatus.id = 'log-substatus'; logSubstatus.className = 'log-substatus'; logSubstatus.textContent = '保留最近 20,000 行；滚动到底部时自动跟随。';
$('#clear-logcat').after(logMarkButton); logMarkButton.after(logSnapshotButton); $('#log-level').after(flutterNoiseToggle); logToolbar.after(logSubstatus);
const logPrimaryRow = document.createElement('div'); logPrimaryRow.className = 'log-primary-row';
const logActions = document.createElement('div'); logActions.className = 'log-actions';
const logAnalysis = document.createElement('div'); logAnalysis.className = 'log-analysis';
const logFilters = document.createElement('div'); logFilters.className = 'log-filters';
const logStatusWrap = document.createElement('div'); logStatusWrap.className = 'log-status-wrap';
const logFilterLabel = document.createElement('span'); logFilterLabel.className = 'log-section-label'; logFilterLabel.textContent = '实时筛选';
const logAnalysisLabel = document.createElement('span'); logAnalysisLabel.className = 'log-section-label'; logAnalysisLabel.textContent = '历史分析';
logActions.append($('#toggle-logcat'), logMarkButton, logSnapshotButton, $('#clear-logcat'));
logAnalysis.append(logAnalysisLabel, crashLimit, crashRecoveryButton);
logStatusWrap.append($('#log-status'));
logPrimaryRow.append(logActions, logAnalysis, logStatusWrap);
// Keep the hidden package select attached to the DOM: Logcat and the global
// target selector share it as the internal source of truth.
logFilters.append(logFilterLabel, $('#log-scope'), $('#log-package'), $('#log-level'), flutterNoiseToggle, $('#log-search'));
logToolbar.replaceChildren(logPrimaryRow, logFilters);
logMarkButton.onclick = () => {
  const note = prompt('为此处日志添加备注（可留空）'); if (note === null) return;
  state.logLines.push({ type: 'marker', raw: note.trim() || '手动标记', note: '网页标记，不影响设备日志。', createdAt: new Date().toLocaleTimeString() });
  if (state.logLines.length > 20000) { state.logLines.shift(); state.logDropped += 1; }
  state.logFollow = true; renderLogcat();
};
logSnapshotButton.onclick = async () => {
  if (!state.selectedSerial) return;
  const serial = state.selectedSerial;
  const packageName = state.logPackage;
  const liveLog = state.logLines.map((line) => line.type === 'marker' ? `[MARK] ${line.createdAt} ${line.raw}` : line.raw).join('\n');
  const original = logSnapshotButton.textContent; logSnapshotButton.disabled = true; logSnapshotButton.textContent = '正在导出…';
  try {
    const deviceEvidence = await api(`/api/devices/${encodeURIComponent(serial)}/logcat/snapshot`, { method: 'POST', body: JSON.stringify({ packageName, limit: 1000 }) });
    const snapshot = { ...deviceEvidence, exportedAt: new Date().toISOString(), liveLog };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
    await saveBlobDownload(blob, `adb-logcat-snapshot-${serial}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    if (state.selectedSerial === serial) $('#log-status').textContent = '问题快照已导出：设备原始日志 + 当前网页实时日志';
  } catch (error) { if (state.selectedSerial === serial) $('#log-status').textContent = `快照导出失败：${error.message}`; }
  finally { logSnapshotButton.disabled = false; logSnapshotButton.textContent = original; }
};
$('#flutter-noise-reduction').onchange = () => { if (state.logcatSource && $('#log-scope').value === 'flutter') { stopLogcat('已更新 Flutter 降噪规则'); toggleLogcat(); } };
$('#logcat-list').onscroll = () => { const list = $('#logcat-list'); const follow = isLogAtBottom(list); if (follow !== state.logFollow) { state.logFollow = follow; list.classList.toggle('paused-follow', !follow); $('#log-substatus').textContent = follow ? '保留最近 20,000 行；自动跟随已恢复。' : '已暂停自动跟随；滚动到底部即可恢复。'; } };
$('#deeplink-form').onsubmit = runDeepLink; $('#clear-deeplink-history').onclick = () => { localStorage.removeItem('adb-device-center.deeplink-history'); renderDeepLinkHistory(); };
$('#push-form').innerHTML = '<h2>推送文件</h2><label class="push-drop-zone">选择文件或拖到页面上<input id="push-file" type="file" multiple required /></label><p id="push-hint" class="push-hint">默认保存到公共 Download 目录。</p><label><span id="push-directory-label">设备目录</span><input id="push-directory" value="/sdcard/Download" required /></label><div id="push-presets" aria-label="常用目录" role="group"></div><button id="browse-push" class="button" type="button">从设备选择目录</button><button class="button primary" type="submit">推送到设备</button>';
$('#transfer-output').setAttribute('aria-live', 'polite');
$('#transfer-output').textContent = '选择文件后点击推送，或将文件拖到页面上直接推送。';
let fileDragDepth = 0;
const isFileDrag = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
function resetFileDrag() { fileDragDepth = 0; $('#file-drop-overlay').classList.add('hidden'); }
document.addEventListener('dragenter', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth += 1;
  $('#file-drop-overlay strong').textContent = filePushBusy ? '正在推送，请等待当前批次完成' : `松开文件，目标：${selectedDevice()?.model || state.selectedSerial || '设备（请先选择）'}`;
  $('#file-drop-overlay span').textContent = isIosDevice() ? 'iOS Simulator 写入所选应用 Documents 目录' : 'APK / AAB 先解析并确认安装；其他文件推送至 Download（同名覆盖）';
  if (document.querySelector('#app-debug-panel:not(.hidden) #app-tab-play-review:not(.hidden)')) { $('#file-drop-overlay strong').textContent = '松开以检查 APK 或 AAB'; $('#file-drop-overlay span').textContent = '仅本地分析，无需设备'; }
  if (document.querySelector('#app-debug-panel:not(.hidden) #app-tab-ipa-review:not(.hidden)')) { $('#file-drop-overlay strong').textContent = '松开以离线体检 .ipa 安装包'; $('#file-drop-overlay span').textContent = '仅本地分析，无需连接手机'; }
  if (document.querySelector('#app-debug-panel:not(.hidden) #app-tab-cert-viewer:not(.hidden)')) {
    $('#file-drop-overlay strong').textContent = '松开以选择签名文件';
    $('#file-drop-overlay span').textContent = '仅在本机读取，不推送到设备';
  }
  $('#file-drop-overlay').classList.remove('hidden');
});
document.addEventListener('dragover', (event) => { if (isFileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = filePushBusy ? 'none' : 'copy'; } });
document.addEventListener('dragleave', (event) => { if (isFileDrag(event) && --fileDragDepth <= 0) resetFileDrag(); });
document.addEventListener('drop', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  resetFileDrag();
  if (filePushBusy) { notifyFilePush('正在推送文件，请等待当前批次完成。'); return; }
  const items = Array.from(event.dataTransfer.items || []);
  if (items.some((item) => item.webkitGetAsEntry?.()?.isDirectory)) { notifyFilePush('暂不支持文件夹，请选择文件，或先将文件夹压缩。'); return; }
  const files = Array.from(event.dataTransfer.files);
  if (document.querySelector('#app-debug-panel:not(.hidden) #app-tab-ipa-review:not(.hidden)') || (files.length === 1 && /\.ipa$/i.test(files[0].name))) {
    if (typeof openIpaReviewPage === 'function') openIpaReviewPage();
    if (typeof inspectIpaFiles === 'function') inspectIpaFiles(files);
    return;
  }
  if (document.querySelector("#app-debug-panel:not(.hidden) #app-tab-play-review:not(.hidden)")) { reviewPlayFiles(files); return; }
  if ((!$('#app-tab-package-compare').classList.contains('hidden') && !$('#app-debug-panel').classList.contains('hidden')) || (files.length === 2 && files.every((file) => /\.apk$/i.test(file.name)))) {
    acceptComparisonDrop(files, event.target.closest?.('[data-comparison-side]')?.dataset.comparisonSide);
    return;
  }
  if (!isIosDevice() && files.some((file) => /\.(apk|aab)$/i.test(file.name))) {
    if (files.length !== 1) { notifyFilePush('安装包请一次拖入一个，以便检查版本和签名。普通文件仍可多选推送。'); return; }
    prepareAndroidPackage(files[0]);
    return;
  }
  if (openFilePush()) pushFiles(files, isIosDevice() ? 'Documents' : '/sdcard/Download');
});
window.addEventListener('blur', resetFileDrag);
document.addEventListener('dragend', resetFileDrag);
renderRecentApkPaths();
document.querySelectorAll('.tab').forEach((button) => button.onclick = () => selectTab(button.dataset.tab));
refreshDevices();

// Keep background discovery separate from manual refreshes and target selection.
let checkingDevices = false;
function deviceFingerprint(devices) {
  return devices.map(d => JSON.stringify([d.serial, d.state, d.platform, d.connectionKind, d.model, d.deviceName])).sort().join('\n');
}
async function checkConnections() {
  if (!discoveryTimer || checkingDevices || document.hidden) return;
  checkingDevices = true;
  const version = deviceRefreshRequest;
  try {
    const devices = await api('/api/devices');
    if (version !== deviceRefreshRequest || deviceFingerprint(devices) === deviceFingerprint(state.devices)) return;
    await refreshDevices(devices);
    renderConnections();
  } catch (_) { /* Keep the last known list during transient service failures. */ }
  finally { checkingDevices = false; }
}
let discoveryTimer;
document.addEventListener('visibilitychange', checkConnections);
