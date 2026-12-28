let resettingApplication = false;
$('#test-reset').onclick = async () => {
  if (resettingApplication || permissionBusy) return;
  const serial = state.selectedSerial, packageName = state.logPackage;
  const output = $('#test-reset-output');
  if (!serial || isIosDevice() || !packageName || selectedDevice()?.state !== 'device') { output.textContent = '请选择在线 Android 设备和目标应用。'; return; }
  if (!confirm(`清除数据并重启\n设备：${selectedDevice().model || serial} (${serial})\n应用：${packageName}\n\n将停止应用、永久清除其登录状态/设置/本地数据，再重新启动。此操作无法撤销，确定继续？`)) return;
  resettingApplication = true; renderPermissionControls();
  output.textContent = `正在重置 ${serial} / ${packageName}…`;
  $('#test-reset-status').textContent = output.textContent;
  try {
    const result = await api(`/api/devices/${encodeURIComponent(serial)}/apps/${encodeURIComponent(packageName)}/reset-test`, { method: 'POST', body: JSON.stringify({ confirmClearData: true }) });
    if (serial !== state.selectedSerial || packageName !== state.logPackage) return;
    $('#test-reset-status').textContent = result.message;
    output.closest('details').open = !result.success;
    output.textContent = `目标：${serial} / ${packageName}\n${result.message}\n${result.steps.map((step) => `${step.success ? '成功' : '失败'} · ${step.step}\n${step.output}`).join('\n')}`;
  } catch (error) { if (serial === state.selectedSerial && packageName === state.logPackage) { output.textContent = `目标：${serial} / ${packageName}\n${error.message}`; $('#test-reset-status').textContent = error.message; output.closest('details').open = true; } }
  finally { resettingApplication = false; renderPermissionControls(); if (serial === state.selectedSerial && packageName === state.logPackage) refreshAppPermissions(); }
};

$('#incident-form').insertAdjacentHTML('afterbegin', `<section class="scrcpy-note"><strong>记录一次复现</strong><p class="push-hint">点击开始后操作手机，出现问题时结束并导出。持续记录 main/system/crash 日志，不清空设备日志；最多 15 分钟或 20 MiB，起始边界精度 1 秒。应用和连接在开始时固定，跨进程重启仍可记录。</p><div class="app-toolbar"><button id="reproduction-start" class="button" type="button">开始复现</button><button id="reproduction-export" class="button primary" type="submit" disabled>结束并导出 ZIP</button><button id="reproduction-discard" class="button" type="button" disabled>丢弃记录</button></div><p id="reproduction-status" role="status" aria-live="polite">尚未开始。</p></section>`);
let reproductionState = null;
$('#reproduction-status').insertAdjacentHTML('beforebegin', '<label>已有复现记录（设备断开后仍可导出）<select id="reproduction-record"><option value="">当前连接</option></select></label>');
let reproductionBusy = false;
let reproductionPolling = false;
function renderReproduction() {
  $('#reproduction-record').disabled = reproductionBusy;
  const item = reproductionState;
  const hasRecord = item && item.status !== 'idle';
  $('#reproduction-start').disabled = reproductionBusy || hasRecord || !state.selectedSerial || isIosDevice() || selectedDevice()?.state !== 'device';
  $('#reproduction-export').disabled = reproductionBusy || !hasRecord;
  $('#reproduction-discard').disabled = reproductionBusy || !hasRecord;
  if ($('#incident-export')) $('#incident-export').disabled = reproductionBusy;
  $('#reproduction-export').textContent = item?.status === 'finished' ? '重新导出 ZIP' : '结束并导出 ZIP';
  $('#reproduction-status').textContent = hasRecord ? `${item.status === 'recording' ? '正在记录' : '记录已结束'} · ${item.serial} · ${item.package || '全部设备日志'} · 开始 ${new Date(item.startedAt).toLocaleTimeString()} · ${(item.bytes / 1024).toFixed(1)} KiB${item.warning ? `\n${item.warning}` : ''}` : '尚未开始。导出后保留本次日志，可重试下载；开始新一轮前请丢弃旧记录。';
}
async function refreshReproduction() {
  if (reproductionBusy || reproductionPolling) return;
  reproductionPolling = true;
  try {
    const records = await api('/api/reproductions');
    const chosen = $('#reproduction-record').value;
    $('#reproduction-record').innerHTML = '<option value="">当前连接</option>' + records.map((item) => `<option value="${escapeHtml(item.serial)}">${escapeHtml(item.serial)} · ${escapeHtml(item.package || '设备日志')} · ${item.status === 'recording' ? '记录中' : '已结束'}</option>`).join('');
    if (records.some((item) => item.serial === chosen)) $('#reproduction-record').value = chosen;
    const activeSerial = $('#reproduction-record').value || state.selectedSerial;
    reproductionState = records.find((item) => item.serial === activeSerial) || null;
    renderReproduction();
  } catch (error) {
    reproductionState = null; renderReproduction();
    $('#reproduction-start').disabled = true;
    $('#reproduction-status').textContent = error.message;
  } finally { reproductionPolling = false; }
}
async function reproductionAction(action) {
  if (reproductionBusy) return;
  const serial = action === 'discard' ? reproductionState?.serial : state.selectedSerial, packageName = state.logPackage || null;
  if (!serial || (action === 'start' && isIosDevice())) return;
  if (action === 'discard' && !confirm('丢弃本次复现日志？未下载的记录将无法恢复。')) return;
  reproductionBusy = true; renderReproduction();
  try {
    await api(`/api/devices/${encodeURIComponent(serial)}/reproduction/${action}`, { method: 'POST', body: JSON.stringify({ package: packageName }) });
  } catch (error) { $('#incident-output').textContent = error.message; }
  finally { reproductionBusy = false; refreshReproduction(); }
}
$('#reproduction-start').onclick = () => reproductionAction('start');
$('#reproduction-discard').onclick = () => reproductionAction('discard');
$('#reproduction-record').onchange = refreshReproduction;
$('#app-tab-logcat').insertAdjacentHTML('afterbegin', '<div class="app-toolbar"><button id="log-reproduction" class="button" type="button">复现记录与现场导出</button></div>');
$('#log-reproduction').onclick = () => selectAppTab('incident');
setInterval(() => { if (!document.hidden && !$('#app-debug-panel').classList.contains('hidden') && !$('#app-tab-incident').classList.contains('hidden')) refreshReproduction(); }, 1500);

syncPermissionTarget();
