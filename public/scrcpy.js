$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-scrcpy" class="app-debug-content hidden">
    <div id="mirror-empty" class="hidden">
      <svg viewBox="0 0 184 112" width="184" height="112" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <defs>
          <radialGradient id="mirror-back-amber" cx="50%" cy="50%" r="50%">
            <stop stop-color="#ffc56e" stop-opacity=".42"/><stop offset=".55" stop-color="#e89435" stop-opacity=".14"/><stop offset="1" stop-color="#e89435" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mirror-back-cool" cx="50%" cy="50%" r="50%">
            <stop stop-color="#e6f0ff" stop-opacity=".22"/><stop offset="1" stop-color="#e6f0ff" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mirror-ground-shadow" cx="50%" cy="50%" r="50%">
            <stop stop-color="#000000" stop-opacity=".75"/><stop offset="1" stop-color="#000000" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="mirror-win-tint" x1="0" y1="0" x2=".9" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".2"/><stop offset=".35" stop-color="#e2e6ef" stop-opacity=".09"/><stop offset=".75" stop-color="#1c1c22" stop-opacity=".35"/><stop offset="1" stop-color="#0e0e12" stop-opacity=".55"/>
          </linearGradient>
          <linearGradient id="mirror-win-fresnel" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".82"/><stop offset=".25" stop-color="#eef2fa" stop-opacity=".32"/><stop offset=".68" stop-color="#ffffff" stop-opacity=".14"/><stop offset="1" stop-color="#ffd591" stop-opacity=".52"/>
          </linearGradient>
          <linearGradient id="mirror-phone-tint" x1="0" y1="0" x2=".85" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".24"/><stop offset=".32" stop-color="#d8dce6" stop-opacity=".11"/><stop offset=".75" stop-color="#18181e" stop-opacity=".42"/><stop offset="1" stop-color="#0c0c10" stop-opacity=".62"/>
          </linearGradient>
          <linearGradient id="mirror-phone-fresnel" x1="0" y1="0" x2=".95" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".92"/><stop offset=".22" stop-color="#f2ecdf" stop-opacity=".42"/><stop offset=".62" stop-color="#ffffff" stop-opacity=".16"/><stop offset="1" stop-color="#ffd288" stop-opacity=".68"/>
          </linearGradient>
          <linearGradient id="mirror-curved-glare" x1="0" y1="0" x2=".4" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".24"/><stop offset=".55" stop-color="#ffffff" stop-opacity=".05"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="mirror-top-spec" x1="0" y1="0" x2="1" y2="0">
            <stop stop-color="#ffffff" stop-opacity="0"/><stop offset=".22" stop-color="#ffffff" stop-opacity=".9"/><stop offset=".62" stop-color="#fff0d4" stop-opacity=".4"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="mirror-caustic-bottom" x1="0" y1="0" x2="1" y2="0">
            <stop stop-color="#ffd28a" stop-opacity="0"/><stop offset=".5" stop-color="#ffd28a" stop-opacity=".55"/><stop offset="1" stop-color="#ffd28a" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="mirror-left-refract" x1="0" y1="0" x2="0" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".55"/><stop offset=".45" stop-color="#ffd58f" stop-opacity=".75"/><stop offset="1" stop-color="#ffd58f" stop-opacity=".1"/>
          </linearGradient>
          <linearGradient id="mirror-pill-glass" x1="0" y1="0" x2=".8" y2="1">
            <stop stop-color="#ffffff" stop-opacity=".18"/><stop offset=".5" stop-color="#ffd28a" stop-opacity=".12"/><stop offset="1" stop-color="#ffffff" stop-opacity=".04"/>
          </linearGradient>
          <clipPath id="mirror-win-clip"><rect x="22" y="14" width="96" height="64" rx="12"/></clipPath>
          <clipPath id="mirror-phone-clip"><rect x="100" y="18" width="46" height="72" rx="11"/></clipPath>
          <filter id="mirror-frost-heavy" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="8"/>
          </filter>
          <filter id="mirror-frost-pass" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="4.5"/>
          </filter>
          <filter id="mirror-icon-glow" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="2.5" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <filter id="mirror-phone-drop" x="80" y="8" width="92" height="104" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
            <feDropShadow dx="-4" dy="7" stdDeviation="6" flood-color="#000000" flood-opacity=".72"/>
          </filter>
        </defs>
        <g transform="translate(8 0)">
          <ellipse cx="84" cy="95" rx="64" ry="7" fill="url(#mirror-ground-shadow)"/>
          <ellipse cx="96" cy="56" rx="44" ry="28" fill="url(#mirror-back-amber)" opacity=".45"/>
          <ellipse cx="44" cy="30" rx="34" ry="22" fill="url(#mirror-back-cool)" opacity=".5"/>
          <g>
            <g clip-path="url(#mirror-win-clip)">
              <rect x="22" y="14" width="96" height="64" fill="#18191e" fill-opacity=".55"/>
              <g filter="url(#mirror-frost-heavy)">
                <circle cx="38" cy="24" r="24" fill="#e6eeff" fill-opacity=".22"/>
                <circle cx="96" cy="58" r="26" fill="#ffbe63" fill-opacity=".34"/>
                <circle cx="62" cy="52" r="18" fill="#ffc975" fill-opacity=".2"/>
              </g>
              <rect x="22" y="14" width="96" height="64" fill="url(#mirror-win-tint)"/>
              <rect x="22" y="14" width="96" height="13" fill="#ffffff" fill-opacity=".08"/>
              <path d="M22 27h96" stroke="#ffffff" stroke-opacity=".12" stroke-width=".6"/>
              <path d="M22 14h96v22C94 46 62 34 22 52Z" fill="url(#mirror-curved-glare)"/>
            </g>
            <rect x="22.35" y="14.35" width="95.3" height="63.3" rx="11.65" stroke="url(#mirror-win-fresnel)" stroke-width=".7"/>
            <path d="M33 14.35h62" stroke="url(#mirror-top-spec)" stroke-width=".75"/>
            <g fill="#ffffff" fill-opacity=".42">
              <circle cx="32" cy="20.5" r="1.15"/><circle cx="37.6" cy="20.5" r="1.15"/><circle cx="43.2" cy="20.5" r="1.15"/>
            </g>
            <rect x="33" y="34" width="54" height="34" rx="6" fill="#09090d" fill-opacity=".44" stroke="#ffffff" stroke-opacity=".16" stroke-width=".6"/>
            <path d="M39 34.3h42" stroke="#ffffff" stroke-opacity=".22" stroke-width=".5"/>
            <g filter="url(#mirror-icon-glow)">
              <path d="M53 49v-1.7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v7.4a2 2 0 0 1-2 2h-4.4" stroke="#f5efe6" stroke-width="1.2"/>
              <path d="M53 54.1a2.6 2.6 0 0 1 2.6 2.6" stroke="#ffcf7d" stroke-width="1.25"/>
              <path d="M53 51.1a5.6 5.6 0 0 1 5.6 5.6" stroke="#ffcf7d" stroke-opacity=".7" stroke-width="1.2"/>
              <circle cx="53.4" cy="56.3" r=".9" fill="#ffe1ab"/>
            </g>
          </g>
          <g filter="url(#mirror-phone-drop)">
            <g clip-path="url(#mirror-phone-clip)">
              <rect x="100" y="18" width="46" height="72" fill="#16171d" fill-opacity=".5"/>
              <g filter="url(#mirror-frost-pass)">
                <rect x="22" y="14" width="96" height="64" rx="12" fill="#ffffff" fill-opacity=".16" stroke="#ffffff" stroke-opacity=".4" stroke-width="2"/>
                <circle cx="108" cy="52" r="18" fill="#ffc46b" fill-opacity=".42"/>
                <circle cx="110" cy="24" r="14" fill="#eef4ff" fill-opacity=".24"/>
              </g>
              <rect x="100" y="18" width="46" height="72" fill="url(#mirror-phone-tint)"/>
              <path d="M100 18h46v20c-14 8-28 4-46 18Z" fill="url(#mirror-curved-glare)"/>
            </g>
            <rect x="100.38" y="18.38" width="45.24" height="71.24" rx="10.62" stroke="url(#mirror-phone-fresnel)" stroke-width=".75"/>
            <path d="M109 18.38h28" stroke="url(#mirror-top-spec)" stroke-width=".8"/>
            <path d="M110 89.62h26" stroke="url(#mirror-caustic-bottom)" stroke-width=".65"/>
            <path d="M100.38 32v40" stroke="url(#mirror-left-refract)" stroke-width=".7"/>
            <circle cx="123" cy="23.2" r="1.15" fill="#ffffff" fill-opacity=".38"/>
            <rect x="105.5" y="28" width="35" height="51" rx="5.5" fill="#0b0c10" fill-opacity=".46" stroke="#ffffff" stroke-opacity=".14" stroke-width=".6"/>
            <rect x="110" y="34.5" width="26" height="14.5" rx="4" fill="url(#mirror-pill-glass)" stroke="#ffffff" stroke-opacity=".24" stroke-width=".55"/>
            <path d="M113 34.75h20" stroke="#ffffff" stroke-opacity=".5" stroke-width=".55"/>
            <circle cx="115.5" cy="41.8" r="1.8" fill="#ffd285" filter="url(#mirror-icon-glow)"/>
            <path d="M121 41.8h10" stroke="#f5d5a3" stroke-opacity=".85" stroke-width="1.15"/>
            <path d="M111 55.8h23M111 61.5h15.5M111 67.2h19" stroke="#ffffff" stroke-opacity=".26" stroke-width="1.15"/>
            <path d="M116.5 84.2h13" stroke="#ffffff" stroke-opacity=".42" stroke-width="1.1"/>
          </g>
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
