$('#app-tab-apps').insertAdjacentHTML('afterbegin', `
  <section id="android-package-panel" class="transfer-card package-panel">
    <h2>APK / AAB 安装与版本对比</h2>
    <div class="app-toolbar"><span>与手机已安装版本对比</span><button id="open-package-compare" type="button" class="button">对比两份 APK（无需设备）</button></div>
    <form id="package-prepare-form"><label class="push-drop-zone">选择安装包，或将 APK / AAB 拖入页面<input id="package-file" type="file" accept=".apk,.aab" /></label>
    <label>或输入电脑本地路径<input id="package-local" placeholder="/path/to/app.apk 或 app.aab" /></label><button class="button" id="package-prepare" type="submit">解析并对比版本</button></form>
    <p class="push-hint">先检查包名、版本和签名，确认后才安装。单文件最大 1 GiB，预览保留 30 分钟。若只是保存安装包到 Download，可使用「文件推送与下载」中的推送表单。</p>
    <details><summary>AAB 支持说明</summary><p class="push-hint">需要 bundletool、Java 和本机 ~/.android/debug.keystore。可运行 brew install bundletool 安装转换工具；调试签名可通过构建一次 Android 调试应用生成。AAB 会转换为调试签名的通用 APK，用于本地测试，不代表 Google Play 的动态交付；仅包含允许融合的功能模块，不支持依赖 Play Asset Delivery 的完整交付验证。正式签名或 Play 签名应用通常无法被该 APK 覆盖。</p></details>
    <div id="package-preview" class="hidden"></div>
    <div id="package-install-controls" class="hidden"><label class="check"><input id="package-replace" type="checkbox" checked />覆盖同包名应用（保留应用数据）</label><label class="check hidden" id="package-downgrade-label"><input id="package-downgrade" type="checkbox" />允许尝试降级（设备仍可能拒绝）</label><button id="package-install" class="button primary" type="button">确认安装到设备</button><button id="package-discard" class="button" type="button">清除预览</button></div>
    <pre id="package-output" role="status" aria-live="polite">请选择在线 Android 设备和安装包。</pre>
  </section>`);
$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-package-compare" class="app-debug-content hidden">
    <div class="tool-head"><strong>两份 APK 对比</strong><span>无需连接手机，比较安装包元信息。</span></div>
    <form id="apk-compare-form"><div class="transfer-grid">
      <label class="push-drop-zone" data-comparison-side="a">APK A · 基准包<input id="apk-compare-a" type="file" accept=".apk" /><span id="apk-compare-name-a">未选择</span></label>
      <label class="push-drop-zone" data-comparison-side="b">APK B · 对比包<input id="apk-compare-b" type="file" accept=".apk" /><span id="apk-compare-name-b">未选择</span></label>
    </div><p class="push-hint">可分别选择文件，或一次拖入两个 APK。查看 B 相对于 A 的版本、权限、架构和签名差异；单文件最大 1 GiB。</p>
    <button id="apk-compare-run" class="button primary" type="submit">开始对比</button></form>
    <pre id="apk-compare-status" role="status" aria-live="polite">请选择两个 APK。</pre><div id="apk-compare-result" class="package-comparison hidden"></div>
  </section>
  <section id="app-tab-incident" class="app-debug-content hidden"><div class="tool-head"><strong>一键导出问题现场</strong><span>将当前截图、近期日志和设备状态打包为 ZIP。</span></div>
  <p id="incident-target" class="scrcpy-note"></p><p class="description">包含设备截图、最近 2000 条设备日志、系统信息，以及顶部所选应用的版本和内存数据。日志可能包含其他应用的记录；未选择应用时导出设备现场。单项失败会记录在 manifest.json 中，仍可下载其他结果。</p>
  <form id="incident-form"><label>复现步骤或备注（可选）<textarea id="incident-note" class="tool-textarea" maxlength="10000" placeholder="例如：打开详情页 → 返回列表 → 再次进入后黑屏"></textarea></label><button id="incident-export" class="button primary" type="submit">采集并下载 ZIP</button></form><pre id="incident-output" role="status" aria-live="polite">尚未导出。</pre></section>`);

let preparedPackage = null;
let packageBusy = false;
let apkCompareBusy = false;
const apkCompareFiles = { a: null, b: null };
function openApkComparison() {
  markWorkspaceNav('#show-app-debug');
  ['#welcome', '#device-command-home', '#command-panel', '#emulator-panel'].forEach((id) => $(id).classList.add('hidden'));
  $('#app-debug-panel').classList.remove('hidden');
  $('#app-debug-device').textContent = '本地 APK 对比 · 无需设备';
  openSidebarForTab('package-compare');
  selectAppTab('package-compare');
}
$('#open-package-compare').onclick = openApkComparison;
function setComparisonFile(side, file) {
  apkCompareFiles[side] = file || null;
  $(`#apk-compare-name-${side}`).textContent = file?.name || '未选择';
  $('#apk-compare-result').classList.add('hidden');
  $('#apk-compare-status').textContent = '文件已更新，点击开始对比。';
}
for (const side of ['a', 'b']) $(`#apk-compare-${side}`).onchange = () => setComparisonFile(side, $(`#apk-compare-${side}`).files[0]);
function acceptComparisonDrop(files, side) {
  if (apkCompareBusy) { notifyFilePush('正在对比，请等待完成。'); return; }
  if (!files.length || files.length > 2 || files.some((file) => !/\.apk$/i.test(file.name))) { notifyFilePush('对比时请拖入一份或两份 APK 文件。'); return; }
  openApkComparison();
  if (files.length === 2) { setComparisonFile('a', files[0]); setComparisonFile('b', files[1]); }
  else setComparisonFile(side || (!apkCompareFiles.a ? 'a' : 'b'), files[0]);
  if (apkCompareFiles.a && apkCompareFiles.b) compareApkFiles();
}
function renderApkComparison(a, b) {
  const list = (values, fallback = '无') => values?.length ? values.join('\n') : fallback;
  const formatBytes = (value) => Number.isFinite(value) ? `${value.toLocaleString()} 字节` : '未知';
  const fields = [
    ['文件', a.filename, b.filename], ['包名', a.packageName, b.packageName], ['应用名称', a.label, b.label],
    ['版本名称', a.versionName, b.versionName], ['版本号', a.versionCode, b.versionCode],
    ['文件大小', formatBytes(a.sizeBytes), formatBytes(b.sizeBytes)],
    ['文件 SHA-256', a.sha256 || '未计算', b.sha256 || '未计算'],
    ['最低 SDK', a.minSdk, b.minSdk], ['目标 SDK', a.targetSdk, b.targetSdk],
    ['原生库架构', list(a.abis, '无原生库架构声明'), list(b.abis, '无原生库架构声明')],
    ['签名证书 SHA-256', list(a.signatures), list(b.signatures)],
  ];
  const added = (b.permissions || []).filter((value) => !(a.permissions || []).includes(value));
  const removed = (a.permissions || []).filter((value) => !(b.permissions || []).includes(value));
  const common = (a.permissions || []).filter((value) => (b.permissions || []).includes(value));
  let version = '包名不同：这是两个不同应用，不判断升级或降级。';
  if (a.packageName === b.packageName) {
    if (/^\d+$/.test(String(a.versionCode ?? '')) && /^\d+$/.test(String(b.versionCode ?? ''))) {
      const delta = BigInt(b.versionCode) - BigInt(a.versionCode);
      version = delta > 0n ? 'B 的版本号更高。' : delta < 0n ? 'B 的版本号更低，属于降级版本。' : '两份 APK 的版本号相同。';
    } else {
      version = '无法比较版本号。';
    }
  }
  const sameSignature = JSON.stringify(a.signatures) === JSON.stringify(b.signatures);
  $('#apk-compare-result').innerHTML = `<p class="scrcpy-note">${escapeHtml(version)} ${sameSignature ? '签名证书一致。' : '签名证书不同，通常不能互相覆盖安装；签名轮换兼容性由 Android 校验。'}</p><table><thead><tr><th>项目</th><th>APK A · 基准包</th><th>APK B · 对比包</th></tr></thead><tbody>${fields.map(([name, left, right]) => `<tr class="${left !== right ? 'apk-difference' : ''}"><th>${escapeHtml(name)}${left !== right ? '（不同）' : ''}</th><td>${escapeHtml(left ?? '未声明')}</td><td>${escapeHtml(right ?? '未声明')}</td></tr>`).join('')}</tbody></table><h3>权限变化（B 相对 A）</h3><p>新增 ${added.length} 项 · 移除 ${removed.length} 项 · 共同 ${common.length} 项</p><div class="transfer-grid"><section><strong>新增权限</strong><pre>${escapeHtml(list(added))}</pre></section><section><strong>移除权限</strong><pre>${escapeHtml(list(removed))}</pre></section></div><details><summary>共同声明的权限（${common.length}）</summary><pre>${escapeHtml(list(common))}</pre></details>`;
  $('#apk-compare-result').classList.remove('hidden');
}
async function compareApkFiles() {
  if (apkCompareBusy) return;
  const files = [apkCompareFiles.a, apkCompareFiles.b];
  if (files.some((file) => !file || !/\.apk$/i.test(file.name) || file.size > 1024 ** 3)) { $('#apk-compare-status').textContent = '请选择两份 APK，单文件不能超过 1 GiB。'; return; }
  apkCompareBusy = true;
  ['apk-compare-run', 'apk-compare-a', 'apk-compare-b'].forEach((id) => $(`#${id}`).disabled = true);
  $('#apk-compare-result').classList.add('hidden');
  $('#apk-compare-status').textContent = '正在读取两份 APK 的版本、权限和签名…';
  try {
    const results = await Promise.allSettled(files.map((file) => api('/api/packages/inspect', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name) }, body: file })));
    const failures = results.flatMap((result, index) => result.status === 'rejected' ? [`APK ${index === 0 ? 'A' : 'B'}：${result.reason.message}`] : []);
    if (failures.length) throw new Error(failures.join('\n'));
    renderApkComparison(results[0].value, results[1].value);
    $('#apk-compare-status').textContent = '对比完成，差异项已高亮。未向设备安装任何应用。';
  } catch (error) { $('#apk-compare-status').textContent = error.message; }
  finally { apkCompareBusy = false; ['apk-compare-run', 'apk-compare-a', 'apk-compare-b'].forEach((id) => $(`#${id}`).disabled = false); }
}
$('#apk-compare-form').onsubmit = (event) => { event.preventDefault(); compareApkFiles(); };
function packageControls(busy) {
  packageBusy = busy;
  ['package-prepare', 'package-install', 'package-discard', 'package-file', 'package-local', 'package-replace', 'package-downgrade'].forEach((id) => $(`#${id}`).disabled = busy);
}
async function discardPreparedPackage({ bestEffort = false } = {}) {
  if (!preparedPackage) return;
  const current = preparedPackage;
  try {
    await api(`/api/devices/${encodeURIComponent(current.serial)}/packages/discard`, { method: 'POST', body: JSON.stringify({ token: current.token }) });
  } catch (error) {
    if (!bestEffort) throw error;
  } finally {
    if (preparedPackage === current) {
      preparedPackage = null;
      $('#package-preview').classList.add('hidden');
      $('#package-install-controls').classList.add('hidden');
    }
  }
}
async function prepareAndroidPackage(file, localPath = '') {
  if (packageBusy) { notifyFilePush('正在解析或安装，请等待当前任务完成。'); return; }
  const device = selectedDevice();
  if (!device || device.platform === 'ios' || device.state !== 'device') { notifyFilePush('请先选择在线 Android 设备。'); return; }
  if (!file && !localPath) { notifyFilePush('请选择 APK / AAB 或填写本地路径。'); return; }
  if (file && localPath) { notifyFilePush('请选择上传文件或本地路径其中一种，避免安装错误的文件。'); return; }
  const filename = localPath || file.name;
  if (!/\.(apk|aab)$/i.test(filename)) { notifyFilePush('仅支持 APK 或 AAB。'); return; }
  if (file?.size > 1024 ** 3) { notifyFilePush('文件不能超过 1 GiB。'); return; }
  const serial = state.selectedSerial;
  showAppDebug(); selectAppTab('apps');
  packageControls(true);
  const output = $('#package-output');
  output.textContent = `目标：${device.model || serial} (${serial})\n正在上传并解析 ${filename}，读取已装版本和签名…${/\.aab$/i.test(filename) ? '\nAAB 转换可能需要几分钟，请等待。' : ''}`;
  try {
    await discardPreparedPackage({ bestEffort: true });
    const result = localPath
      ? await api(`/api/devices/${encodeURIComponent(serial)}/packages/prepare-local`, { method: 'POST', body: JSON.stringify({ localPath }) })
      : await api(`/api/devices/${encodeURIComponent(serial)}/packages/prepare`, { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name) }, body: file });
    preparedPackage = result;
    const previous = result.installed;
    const comparison = ({ new: '首次安装', upgrade: '升级安装', same: '相同版本覆盖安装', downgrade: '检测到降级' })[result.comparison];
    const signature = result.signatureMatch === true ? '签名一致' : result.signatureMatch === false ? '签名不同：通常无法覆盖；签名轮换是否兼容由 Android 校验。不会自动卸载。' : previous.present ? '无法核对已装应用签名，安装时由 Android 校验。' : '新应用';
    $('#package-preview').innerHTML = `<p><strong>${escapeHtml(result.label || result.packageName)}</strong></p><p>包名：<code>${escapeHtml(result.packageName)}</code><br>目标设备：${escapeHtml(result.serial)}</p><table><thead><tr><th></th><th>版本名称</th><th>版本号</th></tr></thead><tbody><tr><td>安装包</td><td>${escapeHtml(result.versionName || '-')}</td><td>${escapeHtml(result.versionCode)}</td></tr><tr><td>手机已安装</td><td>${escapeHtml(previous.versionName || (previous.present ? '-' : '未安装'))}</td><td>${escapeHtml(previous.versionCode || '-')}</td></tr></tbody></table><p>${escapeHtml(comparison)} · ${escapeHtml(signature)}</p>${result.sourceType === 'aab' ? '<p class="scrcpy-note">此 APK 由 AAB 转换，使用本机调试签名。不能用于验证 Play 动态交付。</p>' : ''}`;
    $('#package-preview').classList.remove('hidden');
    $('#package-install-controls').classList.remove('hidden');
    $('#package-downgrade-label').classList.toggle('hidden', result.comparison !== 'downgrade');
    $('#package-downgrade').checked = false;
    $('#package-replace').checked = true;
    output.textContent = '解析完成，请核对目标设备、版本与签名，然后点击确认安装。';
  } catch (error) { output.textContent = error.message; }
  finally { packageControls(false); }
}
$('#package-prepare-form').onsubmit = (event) => { event.preventDefault(); prepareAndroidPackage($('#package-file').files[0], $('#package-local').value.trim()); };
$('#package-discard').onclick = async () => { if (packageBusy) return; packageControls(true); try { await discardPreparedPackage(); $('#package-output').textContent = '预览已清除。'; } catch (error) { $('#package-output').textContent = error.message; } finally { packageControls(false); } };
$('#package-install').onclick = async () => {
  if (packageBusy || !preparedPackage) return;
  if (preparedPackage.serial !== state.selectedSerial) { $('#package-output').textContent = '所选设备已变化，请切回预览中的目标设备或重新解析。'; return; }
  packageControls(true);
  $('#package-output').textContent = `正在安装到 ${preparedPackage.serial}…`;
  try {
    const result = await api(`/api/devices/${encodeURIComponent(preparedPackage.serial)}/packages/install`, { method: 'POST', body: JSON.stringify({ token: preparedPackage.token, replace: $('#package-replace').checked, allowDowngrade: $('#package-downgrade').checked }) });
    $('#package-output').textContent = `${result.hint}\n${result.output}`;
    if (result.success) { await discardPreparedPackage({ bestEffort: true }); if (!isIosDevice()) loadApps(); }
  } catch (error) { $('#package-output').textContent = error.message; }
  finally { packageControls(false); }
};

function updateIncidentTarget() { $('#incident-target').textContent = `设备：${selectedDevice()?.model || state.selectedSerial || '未选择'} · 应用：${state.logPackage || '未选择（仅采集设备现场）'}`; }
$('#app-target-package').addEventListener('change', updateIncidentTarget);
$('#incident-form').onsubmit = async (event) => {
  event.preventDefault();
  if ($('#incident-export').disabled || reproductionBusy) return;
  const useReproduction = event.submitter?.id === 'reproduction-export';
  const serial = useReproduction ? reproductionState?.serial : state.selectedSerial;
  const packageName = useReproduction ? reproductionState?.package : state.logPackage || null;
  if (!serial || (!useReproduction && (isIosDevice() || selectedDevice()?.state !== 'device'))) { $('#incident-output').textContent = '请选择 Android 设备；普通现场采集需要设备在线。'; return; }
  $('#incident-export').disabled = true;
  reproductionBusy = true; renderReproduction();
  $('#incident-output').textContent = `正在采集 ${serial} / ${packageName || '设备现场'}，请稍候…`;
  try {
    const response = await fetch(`/api/devices/${encodeURIComponent(serial)}/incident`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ package: packageName, note: $('#incident-note').value, reproduction: useReproduction }) });
    if (!response.ok) throw new Error(await readErrorMessage(response, '导出失败'));
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') || '')?.[1] || 'device-incident.zip';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    $('#incident-output').textContent = `已导出 ${serial} / ${packageName || '设备现场'}，${(blob.size / 1024).toFixed(1)} KiB。请查看 ZIP 内 manifest.json，确认各项采集是否成功。`;
  } catch (error) { $('#incident-output').textContent = error.message; }
  finally { $('#incident-export').disabled = false; reproductionBusy = false; refreshReproduction(); }
};
