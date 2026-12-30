$('#app-debug-panel').insertAdjacentHTML('beforeend', `
<section id="app-tab-wireless" class="app-debug-content hidden">
  <div class="tool-head"><strong>USB / 无线调试</strong><button class="button" id="wireless-refresh" type="button">刷新连接</button></div>
  <p class="description">USB 和无线可同时连接，选择下面的连接后，新的安装、文件推送、日志和投屏操作会使用该连接。已运行的投屏或传输不会迁移，切换后可停止旧投屏并重新启动。</p>
  <div id="connection-options"></div>
  <div class="transfer-grid">
    <form id="wireless-pair-form" class="transfer-card"><h2>首次配对 · Android 11+</h2><p class="push-hint">手机与电脑在同一局域网。打开「开发者选项 → 无线调试 → 使用配对码配对设备」，保持该弹窗打开。</p><label>配对地址（IP:配对端口）<input id="wireless-pair-address" placeholder="192.168.1.8:37123" required autocomplete="off" /></label><label>6 位配对码<input id="wireless-pair-code" type="password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" required autocomplete="off" /></label><button class="button primary" type="submit">配对设备</button></form>
    <form id="wireless-connect-form" class="transfer-card"><h2>连接 / 重连</h2><p class="push-hint">填写「无线调试」主页的 IP 地址和端口。连接端口与配对端口不同，重新开启无线调试后端口可能变化。</p><label>连接地址（IP:连接端口）<input id="wireless-connect-address" placeholder="192.168.1.8:43567" required autocomplete="off" /></label><button class="button primary" type="submit">连接并使用无线</button><span class="push-hint">USB：插上数据线并授权调试，然后刷新连接，点击「使用 USB」。无需关闭无线调试。</span></form>
  </div>
  <pre id="wireless-output" role="status" aria-live="polite">配对码仅用于本次配对，不保存。</pre>
  <div class="tool-head"><strong>局域网自动发现</strong><button id="wireless-discover" class="button" type="button">扫描设备</button></div><div id="wireless-services" class="wireless-list">未扫描。发现依赖网络允许 mDNS；也可手动填写地址。</div>
  <div class="tool-head"><strong>最近连接地址</strong><button id="wireless-clear-history" class="button" type="button">清空记录</button></div><div id="wireless-history" class="wireless-list"></div>
</section>`);

let wirelessBusy = false;
function wirelessHistory() { try { const items = JSON.parse(localStorage.getItem('device-center.wireless-history') || '[]'); return Array.isArray(items) ? items.filter((item) => typeof item === 'string').slice(0, 8) : []; } catch (_) { return []; } }
function rememberWireless(endpoint) { try { localStorage.setItem('device-center.wireless-history', JSON.stringify([endpoint, ...wirelessHistory().filter((item) => item !== endpoint)].slice(0, 8))); } catch (_) {} renderWirelessHistory(); }
function renderWirelessHistory() {
  $('#wireless-history').innerHTML = wirelessHistory().map((endpoint) => `<button class="button" type="button" data-reconnect="${escapeHtml(endpoint)}">重连 ${escapeHtml(endpoint)}</button>`).join(' ') || '<p class="push-hint">暂无记录。只记录成功连接地址，端口变化后请重新填写。</p>';
  $('#wireless-history').querySelectorAll('[data-reconnect]').forEach((button) => button.onclick = () => { $('#wireless-connect-address').value = button.dataset.reconnect; wirelessAction('connect', button.dataset.reconnect); });
}
function renderConnections() {
  const groups = new Map();
  state.devices.filter((device) => device.platform === 'android').forEach((device) => { const key = device.physicalId || device.serial; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(device); });
  $('#connection-options').innerHTML = [...groups.values()].map((devices) => `<section class="connection-card"><strong>${escapeHtml(displayDeviceName(devices[0]))}</strong>${devices.map((device) => {
    const label = ({ usb: 'USB', wireless: '无线', emulator: '模拟器' })[device.connectionKind] || '设备';
    const active = device.serial === state.selectedSerial;
    return `<div class="connection-option"><span><b>${label}${active ? ' · 当前使用' : ''}</b><small>${escapeHtml(device.serial)} · ${escapeHtml(device.state)}</small></span><button class="button ${active ? 'primary' : ''}" type="button" data-use-connection="${escapeHtml(device.serial)}" ${active || device.state !== 'device' ? 'disabled' : ''}>${active ? '已选择' : `使用 ${label}`}</button>${device.connectionKind === 'wireless' && /^[A-Za-z0-9.-]+:\d+$/.test(device.serial) ? `<button class="button" type="button" data-disconnect="${escapeHtml(device.serial)}">断开无线</button>` : ''}</div>`;
  }).join('')}</section>`).join('') || '<div class="scrcpy-note">暂无 Android 连接。可插入 USB，或在下方配对并连接无线调试。</div>';
  $('#connection-options').querySelectorAll('[data-use-connection]').forEach((button) => button.onclick = () => chooseConnection(button.dataset.useConnection, true));
  $('#connection-options').querySelectorAll('[data-disconnect]').forEach((button) => button.onclick = () => wirelessAction('disconnect', button.dataset.disconnect));
  $('#app-debug-device').textContent = state.selectedSerial ? `当前连接：${state.selectedSerial}` : '尚未选择连接';
}
function showConnections() {
  ['#welcome', '#device-command-home', '#command-panel', '#emulator-panel'].forEach((id) => $(id).classList.add('hidden'));
  $('#app-debug-panel').classList.remove('hidden');
  collapseSidebarGroups();
  selectAppTab('wireless'); markWorkspaceNav('#show-connections');
  $('#app-debug-panel h1').textContent = 'USB / 无线连接';
  $('#app-debug-panel .eyebrow').textContent = 'DEVICE CONNECTIONS';
  renderConnections(); renderWirelessHistory();
}
async function chooseConnection(serial, keepPage = false, preserveView = false) {
  const device = state.devices.find((item) => item.serial === serial);
  if (!device || device.state !== 'device') { notifyFilePush('该连接未就绪，请授权设备或刷新连接。'); return; }
  const previousTab = !$('#app-debug-panel').classList.contains('hidden') ? document.querySelector('.app-debug-content:not(.hidden)')?.id.replace('app-tab-', '') : null;
  const wasEmulators = !$('#emulator-panel').classList.contains('hidden');
  const wasCommand = !$('#command-panel').classList.contains('hidden');
  if (state.logcatSource) stopLogcat('已切换连接，请重新开始日志');
  state.selectedSerial = serial; state.connectionExplicit = true;
  state.logPackage = ''; state.apps = []; state.transferSerial = null; state.appsSerial = null;
  state.appLoadRequest = (state.appLoadRequest || 0) + 1; state.appsLoading = false;
  renderLogPackageOptions(); syncGlobalTargets();
  $('#app-target-package').disabled = true;
  try { localStorage.setItem('device-center.selected-connection', serial); } catch (_) {}
  renderRecordings();
  await refreshDevices();
  if (state.selectedSerial !== serial) return;
  if (keepPage) showConnections();
  else if (preserveView) {
    if (previousTab === 'wireless') showConnections();
    else if (previousTab === 'scrcpy') openMirrorPage();
    else if (previousTab === 'package-compare') openApkComparison();
    else if (previousTab && !isIosPhysicalDevice()) { await showAppDebug(); selectAppTab(previousTab); }
    else if (wasEmulators) showEmulators();
    else if (wasCommand && !isIosDevice()) renderCommand();
  }
}
async function refreshConnections() { await refreshDevices(); showConnections(); }
async function wirelessAction(action, endpoint, code) {
  if (wirelessBusy) return;
  wirelessBusy = true;
  $('#app-tab-wireless').querySelectorAll('button').forEach((button) => button.disabled = true);
  $('#wireless-output').textContent = `${({ pair: '正在配对', connect: '正在连接', disconnect: '正在断开' })[action]} ${endpoint}…`;
  try {
    const result = await api(`/api/adb/wireless/${action}`, { method: 'POST', body: JSON.stringify({ endpoint: endpoint.trim(), ...(action === 'pair' ? { code } : {}) }) });
    if (action === 'connect' && result.success) {
      rememberWireless(result.endpoint);
      if (state.logcatSource) stopLogcat('已切换为无线连接');
      state.selectedSerial = result.endpoint; state.connectionExplicit = true; state.apps = []; state.logPackage = ''; state.transferSerial = null;
      try { localStorage.setItem('device-center.selected-connection', result.endpoint); } catch (_) {}
    }
    if (action === 'disconnect' && result.success && state.selectedSerial === result.endpoint) { state.selectedSerial = null; state.connectionExplicit = true; if (state.logcatSource) stopLogcat('无线连接已断开'); }
    await refreshConnections();
    $('#wireless-output').textContent = `${result.message}\n${result.output}`;
  } catch (error) { $('#wireless-output').textContent = error.message; }
  finally {
    $('#wireless-pair-code').value = '';
    wirelessBusy = false;
    $('#app-tab-wireless').querySelectorAll('button').forEach((button) => {
      if (button.id === 'wireless-discover' && wirelessDiscovering) return;
      button.disabled = false;
    });
    renderConnections();
  }
}
let wirelessDiscovering = false;
$('#show-connections').onclick = showConnections;
$('#wireless-refresh').onclick = refreshConnections;
$('#wireless-pair-form').onsubmit = (event) => { event.preventDefault(); wirelessAction('pair', $('#wireless-pair-address').value, $('#wireless-pair-code').value); };
$('#wireless-connect-form').onsubmit = (event) => { event.preventDefault(); wirelessAction('connect', $('#wireless-connect-address').value); };
$('#wireless-clear-history').onclick = () => { try { localStorage.removeItem('device-center.wireless-history'); } catch (_) {} renderWirelessHistory(); };
$('#wireless-discover').onclick = async () => {
  if (wirelessDiscovering) return;
  wirelessDiscovering = true;
  $('#wireless-discover').disabled = true;
  $('#wireless-services').textContent = '正在扫描局域网…';
  try {
    const data = await api('/api/adb/wireless/discover');
    $('#wireless-services').innerHTML = data.services.length ? data.services.map((item) => `<button class="button" data-fill-type="${escapeHtml(item.type)}" data-fill-endpoint="${escapeHtml(item.endpoint)}">填入${item.type === 'pair' ? '配对' : '连接'}地址 ${escapeHtml(item.endpoint)}</button>`).join(' ') : '<p class="push-hint">未发现可用地址，请手动填写手机显示的 IP 和端口。</p>';
    $('#wireless-services').querySelectorAll('[data-fill-type]').forEach((button) => button.onclick = () => { $(`#wireless-${button.dataset.fillType === 'pair' ? 'pair' : 'connect'}-address`).value = button.dataset.fillEndpoint; });
  } catch (error) { $('#wireless-services').textContent = error.message; }
  finally { wirelessDiscovering = false; $('#wireless-discover').disabled = wirelessBusy; }
};
try { const saved = localStorage.getItem('device-center.selected-connection'); if (saved) { state.selectedSerial = saved; } } catch (_) {}
