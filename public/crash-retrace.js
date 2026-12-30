$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-crash-retrace" class="app-debug-content hidden">
    <div class="tool-head">
      <strong>崩溃与 ANR · ProGuard/R8 反混淆</strong>
      <div class="app-toolbar" style="margin:0">
        <button class="button" type="button" id="crash-refresh">拉取设备记录</button>
        <button class="button" type="button" id="crash-copy-retraced" disabled>复制还原结果</button>
        <button class="button" type="button" id="crash-export-retraced" disabled>导出 TXT</button>
      </div>
    </div>
    <p class="description">从 Android 设备的 DropBox 读取历史崩溃与 ANR（无需提前开 Logcat）；也可离线粘贴混淆堆栈并导入 mapping.txt 直接反混淆。</p>
    <div class="app-toolbar">
      <select id="crash-type" aria-label="记录类型">
        <option value="all">全部（崩溃 + ANR）</option>
        <option value="crash">仅崩溃 (data_app_crash)</option>
        <option value="anr">仅 ANR (data_app_anr)</option>
      </select>
      <input id="crash-filter" type="search" placeholder="按包名或关键词筛选" style="min-width:180px;flex:1" />
      <label class="button">导入 mapping.txt<input hidden type="file" accept=".txt,.map" id="retrace-mapping-file"></label>
      <span id="retrace-mapping-meta" class="tag">未加载映射表</span>
      <button class="button primary" type="button" id="retrace-run">反混淆还原</button>
    </div>
    <p role="status" id="crash-status"></p>
    <div class="crash-layout">
      <div class="crash-list" id="crash-list"><div class="empty">连接 Android 设备后点击「拉取设备记录」，或直接在右侧粘贴堆栈离线反混淆。</div></div>
      <div class="crash-editor">
        <label class="crash-box-label">原始崩溃 / ANR 堆栈<textarea id="retrace-input" rows="10" placeholder="点击左侧记录自动填充，或直接粘贴混淆后的 Android 异常堆栈…"></textarea></label>
        <label class="crash-box-label">反混淆还原结果<pre id="retrace-output" class="crash-output">尚未执行反混淆。</pre></label>
      </div>
    </div>
  </section>`);

let crashMappingText = '';
let crashMappingName = '';
let crashEntries = [];
let crashLastRetraced = '';

function renderCrashList() {
  const list = $('#crash-list');
  const filter = $('#crash-filter').value.trim().toLowerCase();
  const visible = crashEntries.filter((entry) => {
    if (!filter) return true;
    return [entry.packageName, entry.summary, entry.timestamp, entry.tag].join(' ').toLowerCase().includes(filter);
  });
  if (!visible.length) {
    list.innerHTML = '<div class="empty">暂无匹配的崩溃或 ANR 记录。</div>';
    return;
  }
  list.replaceChildren();
  for (const entry of visible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'crash-item';
    const badge = entry.type === 'anr' ? 'ANR' : 'CRASH';
    btn.innerHTML = `<div class="crash-item-head"><span class="tag ${entry.type === 'anr' ? 'warn' : 'danger'}">${badge}</span><code>${escapeHtml(entry.packageName || '未知进程')}</code><small>${escapeHtml(entry.timestamp)}</small></div><p>${escapeHtml(entry.summary)}</p>`;
    btn.onclick = () => {
      for (const el of list.children) el.classList.remove('active');
      btn.classList.add('active');
      $('#retrace-input').value = entry.trace;
      $('#crash-status').textContent = `已载入 ${entry.timestamp} · ${entry.packageName || entry.tag}`;
      if (crashMappingText) runStackRetrace();
    };
    list.append(btn);
  }
}

async function loadCrashHistory() {
  const status = $('#crash-status');
  if (!state.selectedSerial || isIosDevice()) {
    status.textContent = '当前未连接 Android 设备，可直接在右侧粘贴堆栈离线反混淆。';
    return;
  }
  const serial = state.selectedSerial;
  const type = $('#crash-type').value;
  status.textContent = '正在从设备读取 DropBox 崩溃与 ANR 记录…';
  try {
    const data = await api('/api/workbench', {
      method: 'POST',
      body: JSON.stringify({
        action: 'crashes',
        serial,
        type,
        package: state.logPackage || '',
      }),
    });
    if (serial !== state.selectedSerial) return;
    crashEntries = Array.isArray(data.entries) ? data.entries : [];
    renderCrashList();
    status.textContent = crashEntries.length
      ? `已拉取 ${crashEntries.length} 条记录（点击左侧条目载入堆栈）`
      : '设备 DropBox 中暂无崩溃或 ANR 记录。';
  } catch (error) {
    status.textContent = error.message;
  }
}

async function runStackRetrace() {
  const status = $('#crash-status');
  const trace = $('#retrace-input').value;
  if (!trace.trim()) { status.textContent = '请先选择一条崩溃记录或粘贴堆栈文本'; return; }
  if (!crashMappingText.trim()) { status.textContent = '请先导入 ProGuard / R8 的 mapping.txt 文件'; return; }
  status.textContent = '正在执行反混淆还原…';
  try {
    const data = await api('/api/local/retrace', {
      method: 'POST',
      headers: { 'X-Device-Center-Local': '1' },
      body: JSON.stringify({ trace, mapping: crashMappingText }),
    });
    crashLastRetraced = data.retraced || '';
    $('#retrace-output').textContent = crashLastRetraced || '（无输出）';
    $('#crash-copy-retraced').disabled = !crashLastRetraced;
    $('#crash-export-retraced').disabled = !crashLastRetraced;
    status.textContent = `反混淆完成 · 匹配 ${data.matchedFrames} / ${data.totalFrames} 帧（映射表 ${data.mappedClasses} 个类）`;
  } catch (error) {
    status.textContent = error.message;
  }
}

$('#crash-refresh').onclick = loadCrashHistory;
$('#crash-type').onchange = loadCrashHistory;
$('#crash-filter').oninput = renderCrashList;
$('#retrace-run').onclick = runStackRetrace;
$('#retrace-mapping-file').onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 30 * 1024 * 1024) {
    $('#crash-status').textContent = 'mapping.txt 不能超过 30 MiB';
    return;
  }
  try {
    crashMappingText = await file.text();
    crashMappingName = file.name;
    $('#retrace-mapping-meta').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KiB`;
    $('#crash-status').textContent = `已加载映射表 ${file.name}`;
    if ($('#retrace-input').value.trim()) runStackRetrace();
  } catch (error) {
    $('#crash-status').textContent = '读取映射表失败：' + error.message;
  }
};
$('#crash-copy-retraced').onclick = async () => {
  if (!crashLastRetraced) return;
  try {
    await copyTextToClipboard(crashLastRetraced);
    $('#crash-status').textContent = '已复制反混淆堆栈';
  } catch (_) {
    $('#crash-status').textContent = '复制失败，请手动选中复制';
  }
};
$('#crash-export-retraced').onclick = () => {
  if (!crashLastRetraced) return;
  saveBlobDownload(new Blob([crashLastRetraced], { type: 'text/plain;charset=utf-8' }), 'retraced-stacktrace.txt');
};

function openCrashRetracePage() {
  for (const id of ['welcome', 'device-command-home', 'command-panel', 'emulator-panel']) $('#' + id).classList.add('hidden');
  $('#app-debug-panel').classList.remove('hidden');
  $('#app-debug-device').textContent = state.selectedSerial && !isIosDevice()
    ? '目标：' + (selectedDevice()?.model || state.selectedSerial)
    : '离线反混淆可用 · 拉取需 Android';
  selectAppTab('crash-retrace');
  if (state.selectedSerial && !isIosDevice()) loadCrashHistory();
}
$('[data-side-app-tab="crash-retrace"]').onclick = openCrashRetracePage;
