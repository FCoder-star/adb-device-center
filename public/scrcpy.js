$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-scrcpy" class="app-debug-content hidden">
    <div id="mirror-empty" class="hidden">
      <svg viewBox="0 0 220 120" width="220" aria-hidden="true" fill="none" stroke-linecap="round">
        <defs>
          <linearGradient id="mirror-outline" x2=".7" y2="1">
            <stop stop-color="#ffdd98"/><stop offset=".55" stop-color="#ecae5d"/><stop offset="1" stop-color="#9e6b37"/>
          </linearGradient>
          <radialGradient id="mirror-light">
            <stop stop-color="#ffbd63" stop-opacity=".3"/><stop offset="1" stop-color="#ffae47" stop-opacity="0"/>
          </radialGradient>
          <path id="mirror-waves" d="M76 46Q66 59 76 72M67 39Q52 59 67 79M58 32Q38 59 58 86"/>
        </defs>
        <g stroke="#efac58" stroke-width="1.2">
          <use href="#mirror-waves" opacity=".54"/>
          <use href="#mirror-waves" transform="translate(220 0) scale(-1 1)" opacity=".54"/>
        </g>
        <rect x="87" y="16" width="46" height="86" rx="10" stroke="url(#mirror-outline)" stroke-width="1.5"/>
        <path d="M105 22h10m-12 74h14" stroke="#edb96d" stroke-width="1.5"/>
        <circle cx="110" cy="59" r="21" fill="url(#mirror-light)"/>
        <g stroke="#ffcb7d" stroke-width="1.6">
          <path d="M99 62v-8q0-2 2-2h18q2 0 2 2v10q0 2-2 2h-5"/>
          <path d="M99 66l4-5 4 5z" fill="#ffcb7d"/>
        </g>
        <g fill="#ffd28a">
          <circle cx="151" cy="20" r="10" fill="url(#mirror-light)"/>
          <path d="M151 15l.8 4.2 4.2.8-4.2.8-.8 4.2-.8-4.2-4.2-.8 4.2-.8z"/>
          <circle cx="69" cy="94" r="1.5"/><circle cx="41" cy="44" r="1"/>
          <circle cx="179" cy="75" r="1.2"/>
        </g>
      </svg>
      <h2 role="status"></h2>
      <p></p>
      <div><button class="button primary" id="mirror-connect">连接设备</button>
        <button class="button" id="mirror-emulators">模拟器管理</button></div>
    </div>
    <div id="mirror-controls" class="hidden">
    <div class="tool-head"><strong>屏幕投屏与控制</strong><span>在独立窗口中操作当前 Android 设备，支持真机和模拟器。</span></div>
    <div class="scrcpy-status-bar"><span id="scrcpy-target">未选择设备</span><span id="scrcpy-status" class="tag" role="status">未启动</span></div>
    <div id="scrcpy-environment" class="scrcpy-note" role="status">正在检测 scrcpy…</div>
    <div id="scrcpy-install-panel" class="scrcpy-note hidden">
      <p id="scrcpy-install-desc">scrcpy 是电脑端的 Android 投屏工具。点击安装会自动下载并校验对应架构（Intel / Apple Silicon）的官方独立包，无需安装 Homebrew。</p>
      <button id="scrcpy-install" class="button primary" type="button">安装 scrcpy</button>
      <span id="scrcpy-install-status" role="status" aria-live="polite"></span>
      <p id="scrcpy-brew-hint" class="hidden">也可手动从 <a href="https://github.com/Genymobile/scrcpy/releases/latest" target="_blank" rel="noopener noreferrer">Genymobile/scrcpy 官方发布页</a> 下载对应架构的 macOS 压缩包，解压后点击「刷新状态」。</p>
      <details id="scrcpy-install-details"><summary>安装日志</summary><pre id="scrcpy-install-logs">尚未开始安装</pre></details>
    </div>
    <form id="scrcpy-form">
      <fieldset id="scrcpy-options" class="scrcpy-options">
        <label>画质预设<select id="scrcpy-preset"><option value="smooth">流畅 · 1280 / 30 FPS / 4 Mbps</option><option value="balanced" selected>均衡 · 1920 / 60 FPS / 8 Mbps</option><option value="clear">清晰 · 原始尺寸 / 60 FPS / 16 Mbps</option><option value="custom">自定义</option></select></label>
        <div class="scrcpy-checks"><label><input id="scrcpy-control" type="checkbox" checked />允许鼠标与键盘控制</label><label><input id="scrcpy-audio" type="checkbox" />传输手机声音（Android 11+）</label></div>
        <details><summary>更多设置</summary><div class="scrcpy-custom hidden" id="scrcpy-custom">
          <label>最大画面尺寸（0 为原始）<input id="scrcpy-max-size" type="number" min="0" max="8192" value="1920" step="1" /></label>
          <label>帧率上限<input id="scrcpy-max-fps" type="number" min="1" max="120" value="60" step="1" /></label>
          <label>视频码率（Mbps）<input id="scrcpy-bit-rate" type="number" min="1" max="64" value="8" step="1" /></label>
        </div><div class="scrcpy-checks"><label><input id="scrcpy-stay-awake" type="checkbox" />投屏期间保持唤醒（充电时）</label><label><input id="scrcpy-screen-off" type="checkbox" />启动后关闭手机实体屏幕</label></div><p class="push-hint">设置仅在下次启动时生效。仅观看模式不支持改变手机屏幕状态。</p></details>
      </fieldset>
      <div class="app-toolbar"><button id="scrcpy-start" class="button primary" type="submit" disabled>启动投屏</button><button id="scrcpy-stop" class="button" type="button" disabled>停止投屏</button><button id="scrcpy-refresh" class="button" type="button">刷新状态</button></div>
    </form>
    <div id="scrcpy-message" class="scrcpy-note" role="status" aria-live="polite">选择 Android 设备后启动。关闭网页不会停止投屏。</div>
    <details class="scrcpy-help"><summary>操作提示与常见问题</summary><p>鼠标点击、拖动可操作手机，横竖屏自动适应。macOS 默认以 Option 或 Command 为快捷键修饰键：配合 H 返回主页、B 返回、S 打开最近任务、V 粘贴剪贴板。</p><p>中文建议复制后使用投屏窗口的粘贴快捷键；部分安全输入框不支持粘贴。若能看画面但无法控制，请检查手机是否需要额外开启「USB 调试（安全设置）」。</p><p>无线连接需先通过 ADB 配对并连接。卡顿时选择「流畅」。Android 11 的声音转发可能需要启动前解锁手机。受保护的内容可能显示黑屏。</p><p>每台设备最多一个窗口，切换设备不会停止其他窗口。服务退出时会停止由本项目启动的窗口。</p></details>
    <details class="scrcpy-help"><summary>运行日志</summary><p>运行中表示投屏进程已启动；部分版本的日志会延迟输出。画面以独立窗口为准。</p><pre id="scrcpy-logs">暂无日志</pre></details>
    </div>
  </section>`);

function mirrorPageVisible() {
  return Boolean(document.querySelector('#app-debug-panel:not(.hidden) #app-tab-scrcpy:not(.hidden)'));
}
function mirrorReady(device) {
  return device?.platform === 'android' && device.state === 'device';
}
function renderMirrorAvailability() {
  if (!mirrorPageVisible()) return;
  const ready = mirrorReady(selectedDevice());
  $('#mirror-empty').classList.toggle('hidden', ready);
  $('#mirror-controls').classList.toggle('hidden', !ready);
  $('#app-debug-device').textContent = ready ? '目标：' + (selectedDevice().model || state.selectedSerial) : '仅支持 Android';
  if (ready) return;
  const available = state.devices.some(mirrorReady);
  $('#mirror-empty h2').textContent = available ? '请选择 Android 设备' : '无可用 Android 设备';
  $('#mirror-empty p').textContent = available ? '在顶部设备列表中切换到在线 Android 设备即可投屏。' : '请连接 Android 手机并授权 USB 调试，或启动 Android 模拟器。';
  $('#scrcpy-start').disabled = true;
}
function openMirrorPage() {
  for (const id of ['welcome', 'device-command-home', 'command-panel', 'emulator-panel']) $('#' + id).classList.add('hidden');
  $('#app-debug-panel').classList.remove('hidden');
  selectAppTab('scrcpy');
  $('.workspace').scrollTop = 0;
}
$('[data-side-app-tab="scrcpy"]').onclick = openMirrorPage;
$('#mirror-connect').onclick = () => showConnections();
$('#mirror-emulators').onclick = () => showEmulators();

let scrcpyHealth = null;
let scrcpySessions = [];
let scrcpyPolling = false;
let scrcpyInstallation = null;
let scrcpyInstallPending = false;
const scrcpyPending = new Set();
const scrcpyFields = { preset: 'preset', control: 'control', audio: 'audio', stayAwake: 'stay-awake', turnScreenOff: 'screen-off', maxSize: 'max-size', maxFps: 'max-fps', bitRate: 'bit-rate' };
function scrcpyConfiguration() {
  return Object.fromEntries(Object.entries(scrcpyFields).map(([key, id]) => {
    const input = $(`#scrcpy-${id}`);
    return [key, input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value];
  }));
}
function updateScrcpyOptions() {
  const custom = $('#scrcpy-preset').value === 'custom';
  $('#scrcpy-custom').classList.toggle('hidden', !custom);
  $('#scrcpy-custom').querySelectorAll('input').forEach((input) => input.disabled = !custom);
  if (custom) $('#scrcpy-options details').open = true;
  ['stay-awake', 'screen-off'].forEach((id) => {
    $(`#scrcpy-${id}`).disabled = !$('#scrcpy-control').checked;
    if (!$('#scrcpy-control').checked) $(`#scrcpy-${id}`).checked = false;
  });
}
try {
  const saved = JSON.parse(localStorage.getItem('device-center.scrcpy') || '{}');
  for (const [key, id] of Object.entries(scrcpyFields)) {
    const input = $(`#scrcpy-${id}`);
    if (input.type === 'checkbox' && typeof saved[key] === 'boolean') input.checked = saved[key];
    else if (input.type === 'number' && Number.isInteger(saved[key]) && saved[key] >= Number(input.min) && saved[key] <= Number(input.max)) input.value = saved[key];
    else if (key === 'preset' && ['smooth', 'balanced', 'clear', 'custom'].includes(saved[key])) input.value = saved[key];
  }
} catch (_) { /* Invalid or unavailable browser storage uses defaults. */ }
updateScrcpyOptions();
$('#scrcpy-options').onchange = () => { updateScrcpyOptions(); try { localStorage.setItem('device-center.scrcpy', JSON.stringify(scrcpyConfiguration())); } catch (_) {} };

function renderScrcpy() {
  const device = selectedDevice();
  const session = scrcpySessions.find((item) => item.serial === state.selectedSerial);
  const status = session?.status || 'stopped';
  const active = ['starting', 'running', 'stopping'].includes(status);
  const pending = scrcpyPending.has(state.selectedSerial);
  $('#scrcpy-target').textContent = device ? `${device.model || device.serial} · ${device.serial}` : '未选择设备';
  $('#scrcpy-status').textContent = ({ starting: '启动中', running: '运行中', stopping: '停止中', stopped: '已停止', failed: '启动失败 / 连接中断' })[status] || status;
  $('#scrcpy-environment').textContent = scrcpyHealth ? `${scrcpyHealth.message}${scrcpyHealth.ready ? ` · ${scrcpyHealth.version}` : ''}` : '正在检测 scrcpy…';
  const installing = scrcpyInstallPending || scrcpyInstallation?.status === 'installing';
  $('#scrcpy-install-panel').classList.toggle('hidden', Boolean(scrcpyHealth?.ready) && !installing && scrcpyInstallation?.status !== 'failed');
  $('#scrcpy-install').disabled = installing || !scrcpyInstallation?.available;
  $('#scrcpy-install').textContent = installing ? '正在安装…' : scrcpyInstallation?.status === 'failed' ? '重试安装' : '安装 scrcpy';
  $('#scrcpy-install-status').textContent = scrcpyInstallation?.error || (installing ? '正在下载并安装，请保持本地服务运行；刷新网页不会重复安装。' : scrcpyInstallation?.status === 'succeeded' ? '安装完成' : '');
  $('#scrcpy-brew-hint').classList.toggle('hidden', !scrcpyInstallation || (scrcpyInstallation.available && scrcpyInstallation.status !== 'failed'));
  $('#scrcpy-install-logs').textContent = scrcpyInstallation?.logs?.join('\n') || '尚未开始安装';
  $('#scrcpy-start').disabled = pending || active || !scrcpyHealth?.ready || !device || device.platform === 'ios' || device.state !== 'device';
  $('#scrcpy-stop').disabled = pending || !active || status === 'stopping';
  $('#scrcpy-options').disabled = pending || active;
  $('#scrcpy-message').textContent = session?.error || (active ? `投屏目标：${session.serial}。切换设备或刷新网页不会关闭该窗口。${session.options?.control === false ? ' 当前为仅观看模式。' : ''}` : '选择 Android 设备后启动。关闭网页不会停止投屏。');
  $('#scrcpy-logs').textContent = session?.logs?.join('\n') || '暂无日志';
}
async function refreshScrcpy(checkEnvironment = false) {
  renderMirrorAvailability();
  if (!mirrorReady(selectedDevice()) || scrcpyPolling) return;
  scrcpyPolling = true;
  try {
    const [sessions, health, installation] = await Promise.all([api('/api/scrcpy/sessions'), checkEnvironment || !scrcpyHealth ? api('/api/scrcpy/health') : Promise.resolve(scrcpyHealth), api('/api/scrcpy/install')]);
    scrcpySessions = sessions;
    scrcpyHealth = health;
    if (installation.status === 'succeeded' && !scrcpyHealth?.ready) scrcpyHealth = await api('/api/scrcpy/health');
    scrcpyInstallation = installation;
    renderScrcpy();
  } catch (error) {
    $('#scrcpy-message').textContent = `无法读取投屏状态：${error.message}`;
    $('#scrcpy-start').disabled = true;
    $('#scrcpy-stop').disabled = true;
  } finally { scrcpyPolling = false; }
}
async function runScrcpy(action) {
  const serial = state.selectedSerial;
  if (!mirrorReady(selectedDevice()) || scrcpyPending.has(serial)) return;
  scrcpyPending.add(serial);
  renderScrcpy();
  $('#scrcpy-message').textContent = action === 'start' ? '正在检查设备并启动投屏窗口…' : '正在关闭投屏窗口…';
  try {
    const session = await api(`/api/devices/${encodeURIComponent(serial)}/scrcpy/${action}`, { method: 'POST', body: JSON.stringify(action === 'start' ? scrcpyConfiguration() : {}) });
    scrcpySessions = [...scrcpySessions.filter((item) => item.serial !== serial), session];
    renderScrcpy();
  } catch (error) { if (serial === state.selectedSerial) $('#scrcpy-message').textContent = error.message; }
  finally {
    scrcpyPending.delete(serial);
    // Preserve request errors for the active device until the next status refresh.
    const sameDevice = serial === state.selectedSerial;
    const message = sameDevice ? $('#scrcpy-message').textContent : null;
    renderScrcpy();
    if (sameDevice && message != null) $('#scrcpy-message').textContent = message;
  }
}
$('#scrcpy-form').onsubmit = (event) => { event.preventDefault(); runScrcpy('start'); };
$('#scrcpy-stop').onclick = () => runScrcpy('stop');
$('#scrcpy-refresh').onclick = () => refreshScrcpy(true);
$('#scrcpy-install').onclick = async () => {
  if (scrcpyInstallPending || scrcpyInstallation?.status === 'installing') return;
  scrcpyInstallPending = true;
  renderScrcpy();
  $('#scrcpy-install-details').open = true;
  try { scrcpyInstallation = await api('/api/scrcpy/install', { method: 'POST', body: '{}' }); }
  catch (error) { scrcpyInstallation = { ...scrcpyInstallation, status: 'failed', error: error.message }; }
  finally { scrcpyInstallPending = false; renderScrcpy(); }
};
onTargetChange(() => renderScrcpy());
setInterval(() => { if (!document.hidden && !$('#app-debug-panel').classList.contains('hidden') && !$('#app-tab-scrcpy').classList.contains('hidden')) refreshScrcpy(); }, 1500);
