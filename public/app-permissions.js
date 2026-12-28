$('#app-debug-panel').insertAdjacentHTML('beforeend', `
<section id="app-tab-permissions" class="app-debug-content hidden">
  <div class="tool-head"><strong>权限与重置</strong><button id="permissions-refresh-apps" class="button" type="button">刷新应用列表</button></div>
  <p class="description">调整目标应用的授权，或重置测试状态。应用相关操作使用顶部所选应用，广告 ID 设置使用当前设备。</p>
  <p id="permissions-target" class="scrcpy-note">请选择在线 Android 设备和目标应用。</p>
  <section class="permission-card">
    <div class="tool-head"><h2>快捷设置</h2><button id="permissions-more-settings" class="button" type="button">更多系统设置 →</button></div>
    <p id="permissions-shortcut-target" class="push-hint">通知设置和应用详情需要先在顶部选择目标应用；广告 ID 只需连接设备。</p>
    <div class="settings-grid">
      <button class="settings-card" type="button" data-permission-setting="notifications" disabled><b>◉ 通知设置</b><small>当前应用的通知开关、渠道与提示方式</small></button>
      <button class="settings-card" type="button" data-permission-setting="advertisingId" disabled><b>◎ Google 广告 ID（GAID）</b><small>当前设备的广告 ID 设置，无需选择应用</small></button>
      <button class="settings-card" type="button" data-permission-setting="app" disabled><b>▣ 应用详情</b><small>当前应用的权限、存储与默认打开方式</small></button>
    </div>
    <p id="permissions-shortcut-status" class="push-hint" role="status" aria-live="polite"></p>
  </section>
  <section class="permission-card">
    <div class="tool-head"><h2>应用权限</h2><div class="permission-actions"><button id="permissions-refresh" class="button" type="button">刷新权限</button><button id="permissions-settings" class="button" type="button">在设备上管理权限 ↗</button></div></div>
    <p class="push-hint">授权或撤销单项运行时权限；「重置申请」会撤销授权并清除该权限的用户选择标记，便于重新测试申请弹窗。应用本地数据保留。</p>
    <p class="push-hint">通知、照片与视频等权限按设备系统版本展示。部分照片访问、特殊权限和厂商限制请使用设备权限设置；重置后能否再次弹窗取决于系统规则和应用逻辑。</p>
    <div id="permissions-status" role="status" aria-live="polite">尚未读取。</div>
    <div id="permissions-list" class="permission-list"></div>
    <div class="permission-reset-row"><div><strong>重置可调整的权限</strong><p class="push-hint">逐项撤销并清除用户选择标记，保留登录状态和本地数据。撤销权限可能使应用进程退出。</p></div><button id="permissions-reset-all" class="button" type="button" disabled>重置权限申请</button></div>
    <details id="permissions-operation-details" class="hidden"><summary>权限操作详情</summary><pre id="permissions-output"></pre></details>
  </section>
  <section id="test-reset-panel" class="permission-card permission-data-reset">
    <h2>清除应用数据</h2><p class="push-hint">停止应用 → 清除全部本地数据 → 重新启动。登录状态、设置和本地文件将永久删除；不卸载应用，也不清除云端数据。不保证重置所有系统权限。</p>
    <button id="test-reset" type="button" class="button danger-button" disabled>清除数据并重启</button>
    <p id="test-reset-status" role="status" aria-live="polite">需要重新登录或完整重测时使用，执行前会再次确认。</p>
    <details><summary>数据重置执行详情</summary><pre id="test-reset-output">尚未执行。</pre></details>
  </section>
</section>`);

let permissionSnapshot = null;
let permissionBusy = false;
let permissionLoading = false;
let permissionRequest = 0;
let permissionTargetKey = '';
let permissionShortcutKey = '';
const permissionNames = {
  CAMERA: '相机', RECORD_AUDIO: '麦克风', POST_NOTIFICATIONS: '通知',
  READ_MEDIA_IMAGES: '照片', READ_MEDIA_VIDEO: '视频', READ_MEDIA_AUDIO: '音频',
  READ_MEDIA_VISUAL_USER_SELECTED: '用户选定的照片与视频', READ_EXTERNAL_STORAGE: '读取存储', WRITE_EXTERNAL_STORAGE: '写入存储',
  ACCESS_FINE_LOCATION: '精确位置', ACCESS_COARSE_LOCATION: '大致位置', ACCESS_BACKGROUND_LOCATION: '后台位置',
  READ_CONTACTS: '读取联系人', WRITE_CONTACTS: '修改联系人', GET_ACCOUNTS: '账号',
  READ_CALENDAR: '读取日历', WRITE_CALENDAR: '修改日历', READ_PHONE_STATE: '电话状态', CALL_PHONE: '拨打电话',
  READ_PHONE_NUMBERS: '电话号码', READ_CALL_LOG: '读取通话记录', WRITE_CALL_LOG: '修改通话记录',
  SEND_SMS: '发送短信', READ_SMS: '读取短信', RECEIVE_SMS: '接收短信',
  BLUETOOTH_SCAN: '蓝牙扫描', BLUETOOTH_CONNECT: '蓝牙连接', BLUETOOTH_ADVERTISE: '蓝牙广播',
  NEARBY_WIFI_DEVICES: '附近 Wi-Fi 设备', BODY_SENSORS: '身体传感器', ACTIVITY_RECOGNITION: '身体活动',
};
function permissionTarget() {
  return state.selectedSerial && state.logPackage && !isIosDevice() && selectedDevice()?.state === 'device'
    ? { serial: state.selectedSerial, packageName: state.logPackage } : null;
}
function permissionKey(target = permissionTarget()) { return target ? `${target.serial}/${target.packageName}` : ''; }
function permissionUrl(target) { return `/api/devices/${encodeURIComponent(target.serial)}/apps/${encodeURIComponent(target.packageName)}/permissions`; }
function isResettingApplication() { return typeof resettingApplication !== 'undefined' && resettingApplication; }
function renderPermissionControls() {
  const target = permissionTarget();
  const busy = permissionBusy || isResettingApplication();
  $('#permissions-refresh').disabled = !target || busy || permissionLoading;
  $('#permissions-settings').disabled = !target || busy;
  const shortcutDeviceReady = state.selectedSerial && !isIosDevice() && selectedDevice()?.state === 'device';
  $('#permissions-shortcut-target').textContent = target
    ? `通知设置和应用详情将打开：${target.packageName}。广告 ID 使用当前设备。`
    : '通知设置和应用详情需要先在顶部选择目标应用；广告 ID 只需连接设备。';
  $('#app-tab-permissions').querySelectorAll('[data-permission-setting]').forEach((button) => {
    button.disabled = !shortcutDeviceReady || busy;
  });
  $('#permissions-refresh-apps').disabled = !state.selectedSerial || isIosDevice() || busy;
  $('#test-reset').disabled = !target || busy;
  const ready = permissionSnapshot && permissionKey(permissionSnapshot) === permissionKey() && !busy && !permissionLoading;
  $('#permissions-reset-all').disabled = !ready || !permissionSnapshot.permissions.some((p) => p.editable);
  $('#permissions-list').querySelectorAll('[data-permission-action]').forEach((button) => { button.disabled = !ready; });
}
function syncPermissionTarget() {
  if (!$('#app-tab-permissions')) return;
  const shortcutKey = JSON.stringify([state.selectedSerial, state.logPackage]);
  if (shortcutKey !== permissionShortcutKey) {
    permissionShortcutKey = shortcutKey;
    $('#permissions-shortcut-status').textContent = '';
  }
  const key = permissionKey();
  if (key !== permissionTargetKey) {
    permissionTargetKey = key; permissionSnapshot = null; permissionRequest++; permissionLoading = false;
    $('#permissions-list').innerHTML = '';
    $('#permissions-operation-details').classList.add('hidden');
    $('#test-reset-output').textContent = '尚未执行。';
    $('#test-reset-status').textContent = '需要重新登录或完整重测时使用，执行前会再次确认。';
    $('#permissions-status').textContent = key ? '点击刷新权限读取当前授权状态。' : '请选择在线 Android 设备和目标应用。';
    if (key && !$('#app-tab-permissions').classList.contains('hidden')) refreshAppPermissions();
  }
  $('#permissions-target').textContent = key ? `目标：${selectedDevice().model || state.selectedSerial} · ${state.selectedSerial} / ${state.logPackage}` : '请选择在线 Android 设备和目标应用。';
  renderPermissionControls();
}
function renderAppPermissions(snapshot) {
  permissionSnapshot = { ...snapshot, packageName: snapshot.package };
  const items = snapshot.permissions;
  $('#permissions-list').innerHTML = items.map((item) => {
    const label = permissionNames[item.name.replace(/^android\.permission\./, '')] || item.name;
    const flags = item.flags.includes('USER_FIXED') ? ' · 已固定用户选择' : item.flags.includes('USER_SET') ? ' · 已有用户选择' : '';
    return `<article class="permission-row"><div class="permission-name"><strong>${escapeHtml(label)}</strong><code>${escapeHtml(item.name)}</code><small>${escapeHtml(item.reason || flags.replace(/^ · /, '') || '无用户选择标记')}</small></div><span class="tag ${item.granted ? 'permission-granted' : ''}">${item.granted ? '已授权' : '未授权'}</span><div class="permission-actions">${item.editable ? `<button type="button" class="button" data-permission-action="${item.granted ? 'revoke' : 'grant'}" data-permission="${escapeHtml(item.name)}">${item.granted ? '撤销' : '授权'}</button><button type="button" class="button" data-permission-action="reset" data-permission="${escapeHtml(item.name)}">重置申请</button>` : '<span class="push-hint">设备设置中查看</span>'}</div></article>`;
  }).join('') || '<div class="empty">未发现系统返回的运行时权限。可在设备权限设置中查看其他权限。</div>';
  $('#permissions-status').textContent = `Android 用户 ${snapshot.userId} · ${items.length} 项运行时权限 · ${items.filter((p) => p.granted).length} 项已授权`;
  $('#permissions-list').querySelectorAll('[data-permission-action]').forEach((button) => button.onclick = () => changeAppPermission(button.dataset.permissionAction, button.dataset.permission));
  renderPermissionControls();
}
async function refreshAppPermissions() {
  const target = permissionTarget();
  const request = ++permissionRequest;
  permissionSnapshot = null; $('#permissions-list').innerHTML = '';
  if (!target) { permissionLoading = false; $('#permissions-status').textContent = '请选择在线 Android 设备和目标应用。'; renderPermissionControls(); return; }
  permissionTargetKey = permissionKey(target);
  $('#permissions-target').textContent = `目标：${selectedDevice().model || target.serial} · ${target.serial} / ${target.packageName}`;
  permissionLoading = true; renderPermissionControls();
  $('#permissions-status').textContent = '正在读取权限…';
  try {
    const result = await api(permissionUrl(target));
    if (request === permissionRequest && permissionKey(target) === permissionKey()) renderAppPermissions(result);
  } catch (error) {
    if (request === permissionRequest && permissionKey(target) === permissionKey()) $('#permissions-status').textContent = `读取失败：${error.message}。可刷新重试或打开设备权限设置。`;
  } finally { if (request === permissionRequest) { permissionLoading = false; renderPermissionControls(); } }
}
async function changeAppPermission(action, permission) {
  const target = permissionTarget(), snapshot = permissionSnapshot;
  if (!target || !snapshot || permissionBusy || isResettingApplication() || permissionLoading || permissionKey(snapshot) !== permissionKey(target)) return;
  const labels = { grant: '授权', revoke: '撤销权限', reset: '重置权限申请', resetAll: '重置全部可调整的权限申请' };
  const effect = action === 'grant' ? '将授予此权限。' : action === 'revoke' ? '将撤销此权限，应用进程可能退出。' : '将撤销授权并清除用户选择标记，应用进程可能退出；不保证所有场景都能重新弹窗。';
  if (!confirm(`${labels[action]}\n设备：${target.serial}\n应用：${target.packageName}\nAndroid 用户：${snapshot.userId}\n${permission || '范围：当前应用所有可调整的运行时权限'}\n\n${effect}\n保留登录状态和本地数据，确定继续？`)) return;
  permissionBusy = true; renderPermissionControls();
  $('#permissions-status').textContent = '正在调整权限…';
  try {
    const result = await api(permissionUrl(target), { method: 'POST', body: JSON.stringify({ action, permission, userId: snapshot.userId, confirmed: true }) });
    if (permissionKey(target) !== permissionKey()) return;
    if (result.snapshot) renderAppPermissions(result.snapshot);
    else { permissionSnapshot = null; $('#permissions-list').innerHTML = ''; }
    $('#permissions-status').textContent = result.success ? '权限操作完成，已读取并验证最新状态。' : '部分操作失败或状态未确认，请查看详情后刷新。';
    $('#permissions-output').textContent = `目标：${target.serial} / ${target.packageName}\n${result.results.map((item) => `${item.success ? '成功' : '未完成'} · ${item.permission}\n${item.steps.map((s) => `${s.command}：${s.success ? '成功' : '失败'} ${s.output}`).join('\n')}${item.warning ? `\n${item.warning}` : ''}`).join('\n\n')}${result.warning ? `\n${result.warning}` : ''}`;
    $('#permissions-operation-details').classList.remove('hidden');
    $('#permissions-operation-details').open = !result.success;
  } catch (error) {
    if (permissionKey(target) === permissionKey()) {
      permissionSnapshot = null; $('#permissions-list').innerHTML = '';
      $('#permissions-status').textContent = `操作失败：${error.message}。请刷新状态后重试。`;
    }
  } finally { permissionBusy = false; renderPermissionControls(); }
}
$('#permissions-refresh').onclick = refreshAppPermissions;
$('#permissions-refresh-apps').onclick = async () => { await loadApps(); syncPermissionTarget(); };
$('#permissions-reset-all').onclick = () => changeAppPermission('resetAll');
async function openPermissionSetting(setting) {
  if (permissionBusy || isResettingApplication()) return;
  const output = $(setting === 'permissions' ? '#permissions-status' : '#permissions-shortcut-status');
  const target = setting === 'advertisingId' && state.selectedSerial && !isIosDevice() && selectedDevice()?.state === 'device'
    ? { serial: state.selectedSerial, packageName: '' } : permissionTarget();
  if (!target) {
    output.textContent = !state.selectedSerial || isIosDevice() || selectedDevice()?.state !== 'device'
      ? '请先连接并选择在线 Android 设备。'
      : '请先在页面顶部的「目标应用」中选择应用，再点击此入口。';
    if (!$('#app-target-package').disabled) $('#app-target-package').focus();
    return;
  }
  const key = JSON.stringify([state.selectedSerial, state.logPackage]);
  permissionBusy = true; renderPermissionControls();
  output.textContent = '正在打开设备系统设置…';
  try {
    const result = await api('/api/settings-open', { method: 'POST', body: JSON.stringify({ serial: target.serial, packageName: target.packageName, target: setting }) });
    if (key !== JSON.stringify([state.selectedSerial, state.logPackage])) return;
    const message = { permissions: '已打开设备权限设置。操作完成后点击「刷新权限」。', notifications: '已打开当前应用的通知设置。', app: '已打开当前应用的应用详情。', advertisingId: '已打开 Google 广告 ID 设置。' }[setting];
    output.textContent = result.success ? (result.message || message) : (result.stderr || '无法打开设备设置');
  } catch (error) { if (key === JSON.stringify([state.selectedSerial, state.logPackage])) output.textContent = error.message; }
  finally { permissionBusy = false; renderPermissionControls(); }
}
$('#permissions-settings').onclick = () => openPermissionSetting('permissions');
$('#app-tab-permissions').querySelectorAll('[data-permission-setting]').forEach((button) => {
  button.onclick = () => openPermissionSetting(button.dataset.permissionSetting);
});
$('#permissions-more-settings').onclick = () => selectAppTab('settings');
