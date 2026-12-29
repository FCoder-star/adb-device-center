// Feature functions; shared state and requests are defined in core.js.
function parseLogLine(line) {
  const match = line.match(/^(\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\s+(\d+)\s+(\d+)\s+([VDIWEF])\s+([^:]+):\s?(.*)$/);
  return match ? { type: 'line', raw: line, time: match[1], pid: match[2], level: match[4], tag: match[5].trim(), message: match[6] } : { type: 'line', raw: line, level: '', tag: '', message: line };
}

function isLogAtBottom(list) { return list.scrollTop + list.clientHeight >= list.scrollHeight - 28; }
function stopLogcat(status = '已停止') {
  if (state.logcatSource) state.logcatSource.close();
  state.logcatSource = null;
  if (state.logRenderTimer) { clearTimeout(state.logRenderTimer); state.logRenderTimer = null; }
  $('#toggle-logcat').textContent = '开始日志';
  $('#log-status').textContent = status;
}

function selectLogView(view) {
  const recovery = view === 'recovery';
  $('#logcat-list').classList.toggle('hidden', recovery);
  $('#log-recovery-output').classList.toggle('hidden', !recovery);
  $('#log-view-live').classList.toggle('active', !recovery);
  $('#log-view-recovery').classList.toggle('active', recovery);
}

function appendLogEntry(entry) {
  state.logLines.push(entry);
  if (state.logLines.length > 20500) {
    const removed = state.logLines.length - 20000;
    state.logLines.splice(0, removed);
    state.logDropped += removed;
  }
}

function toggleLogcat() {
  if (state.logcatSource) { stopLogcat(); return; }
  if (!state.selectedSerial) return;
  const scope = $('#log-scope').value;
  const packageName = $('#log-package').value;
  if ((scope === 'app' || scope === 'flutter') && !packageName) { $('#log-status').textContent = '请选择目标应用'; return; }
  selectLogView('live');
  state.logLines = []; state.logDropped = 0; state.logReceived = 0; state.logMeta = null; state.logFollow = true; state.logReconnects = 0; renderLogcat();
  const parameters = new URLSearchParams({ scope, ...(packageName ? { package: packageName } : {}), ...(scope === 'flutter' && $('#flutter-noise-reduction')?.checked ? { reduceNoise: 'true' } : {}) });
  const source = new EventSource(`/api/devices/${encodeURIComponent(state.selectedSerial)}/logcat/stream?${parameters}`);
  state.logcatSource = source; $('#toggle-logcat').textContent = '停止日志'; $('#log-status').textContent = '连接中…';
  source.onopen = () => { if (state.logcatSource === source) $('#log-status').textContent = '实时接收中'; };
  source.onmessage = (event) => {
    if (state.logcatSource !== source) return;
    let raw;
    try { raw = JSON.parse(event.data); } catch (_) { return; }
    appendLogEntry(parseLogLine(raw));
    state.logReceived += 1;
    scheduleLogcatRender();
  };
  source.addEventListener('meta', (event) => {
    if (state.logcatSource !== source) return;
    let meta;
    try { meta = JSON.parse(event.data); } catch (_) { return; }
    const previous = state.logMeta?.pids || [];
    state.logMeta = meta;
    const processes = meta.platform === 'ios' ? 'Unified Logging' : meta.pids?.length ? `PID ${meta.pids.join(', ')}` : '等待应用进程启动';
    if (meta.rebound && previous.join(',') !== (meta.pids || []).join(',')) {
      appendLogEntry({ type: 'marker', raw: `进程重绑：${previous.length ? previous.join(', ') : '未运行'} -> ${meta.pids?.length ? meta.pids.join(', ') : '等待启动'}`, note: '应用进程发生变化，实时过滤已自动更新。', createdAt: new Date().toLocaleTimeString() });
      scheduleLogcatRender();
    }
    const targetPrefix = meta.packageName ? `${meta.packageName} · ` : '';
    $('#log-status').textContent = `${targetPrefix}${processes}`;
  });
  source.onerror = () => {
    if (state.logcatSource !== source) return;
    if (source.readyState === EventSource.CLOSED) {
      stopLogcat('日志连接已关闭，请检查设备或重试');
      return;
    }
    state.logReconnects += 1;
    $('#log-status').textContent = `连接暂断，正在重连（第 ${state.logReconnects} 次）`;
  };
}

function isExceptionStart(line) { return /FATAL EXCEPTION|AndroidRuntime|Fatal signal|ANR in |OutOfMemoryError|FlutterError|Unhandled Exception|SIG(?:SEGV|ABRT|BUS|ILL|FPE)/i.test(`${line.tag} ${line.message}`); }
function isStackLine(line) { return !line.type || /^\s+/.test(line.raw) || /^(at\s|Caused by:|\.\.\. \d+ more|#\d+\s)/.test(line.message) || /Caused by:|Exception|Error|#\d+\s+/i.test(line.message); }
function renderLogItem(line) {
  if (line.type === 'marker') return `<div class="log-marker">${escapeHtml(line.createdAt || '')} · ${escapeHtml(line.raw)}${line.note ? ` · ${escapeHtml(line.note)}` : ''}</div>`;
  return `<div class="log-line ${line.level === 'E' || line.level === 'F' ? 'error' : line.level === 'W' ? 'warn' : 'info'}">${escapeHtml(line.raw)}</div>`;
}
function renderLogcat() {
  const list = $('#logcat-list'); const query = $('#log-search').value.trim().toLowerCase(); const level = $('#log-level').value;
  const rank = { V:0, D:1, I:2, W:3, E:4, F:5 }; const threshold = { E:4, W:3, I:2 }[level] ?? 0;
  const filtered = state.logLines.filter((line) => line.type === 'marker' || ((!level || (rank[line.level] ?? 0) >= threshold) && (!query || `${line.tag} ${line.message} ${line.pid || ''}`.toLowerCase().includes(query))));
  const lines = filtered.slice(-800); const chunks = []; const eventTexts = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.type === 'line' && isExceptionStart(line)) {
      const block = [line]; let next = index + 1;
      while (next < lines.length && block.length < 180 && lines[next].type === 'line' && isStackLine(lines[next])) { block.push(lines[next]); next += 1; }
      const text = block.map((item) => item.raw).join('\n');
      const eventIndex = eventTexts.push(text) - 1;
      const summaryMessage = (line.message || line.raw).slice(0, 180);
      chunks.push(`<details class="log-event" open><summary>${escapeHtml(line.time || '异常')} · ${escapeHtml(line.tag || '异常')} · ${escapeHtml(summaryMessage)}<button class="button log-event-copy" type="button" data-copy-log-index="${eventIndex}">复制</button></summary><pre>${escapeHtml(text)}</pre></details>`); index = next - 1;
    } else chunks.push(renderLogItem(line));
  }
  const follow = state.logFollow && isLogAtBottom(list);
  list.classList.toggle('paused-follow', !state.logFollow);
  list.innerHTML = chunks.join('') || '<div class="empty">等待日志…</div>';
  list.querySelectorAll('[data-copy-log-index]').forEach((button) => button.onclick = async (event) => {
    event.preventDefault(); event.stopPropagation();
    const text = eventTexts[Number(button.dataset.copyLogIndex)] || '';
    try { await navigator.clipboard.writeText(text); button.textContent = '已复制'; setTimeout(() => { button.textContent = '复制'; }, 1200); } catch (_) { button.textContent = '复制失败'; }
  });
  if (follow) list.scrollTop = list.scrollHeight;
  if (state.logcatSource) {
    const processLabel = state.logMeta ? (state.logMeta.platform === 'ios' ? `${state.logMeta.packageName || '全部进程'} · Unified Logging` : state.logMeta.pids?.length ? `${state.logMeta.packageName} · PID ${state.logMeta.pids.join(', ')}` : `${state.logMeta.packageName} · 等待应用进程启动`) : ($('#log-scope').value === 'all' ? '全部设备' : $('#log-scope').value === 'crash' ? '崩溃与异常' : '正在识别应用进程');
    const countLabel = `接收 ${state.logReceived} · 保留 ${state.logLines.length}${state.logDropped ? ` · 淘汰 ${state.logDropped}` : ''}`;
    $('#log-status').textContent = `${processLabel} · ${countLabel}`;
    $('#log-substatus').textContent = `视图显示末 800 行 · ${state.logFollow ? '自动跟随开启' : '已暂停自动跟随'} · 浏览器重连 ${state.logReconnects} 次`;
  }
}

function scheduleLogcatRender() {
  if (state.logRenderTimer) return;
  state.logRenderTimer = setTimeout(() => {
    state.logRenderTimer = null;
    renderLogcat();
  }, 240);
}

async function recoverCrashes() {
  if (!state.selectedSerial) return;
  const request = beginTargetRequest('crash-recovery');
  const button = $('#recover-crashes'); button.disabled = true; $('#log-status').textContent = '正在读取设备历史崩溃日志…';
  try {
    const parameters = new URLSearchParams({ limit: $('#crash-limit').value || '1000', ...(request.packageName ? { package: request.packageName } : {}) });
    const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/logcat/crash-recovery?${parameters}`, { signal: request.signal });
    if (!request.current()) return;
    renderCrashDiagnosis(result);
    selectLogView('recovery');
    $('#log-status').textContent = `已导出最近 ${result.limit} 行原始日志及诊断信息`;
  } catch (error) { if (request.current()) $('#log-status').textContent = error.message; }
  finally { if (request.current()) button.disabled = false; }
}

function renderCrashDiagnosis(result) {
  const diagnosis = result.diagnosis || {}; const critical = diagnosis.criticalCount || 0;
  const exitDiagnosis = result.exitDiagnosis || {}; const appCrashes = exitDiagnosis.appCrashes || [];
  const status = appCrashes.length ? `发现历史应用崩溃：${appCrashes[0].timestamp} · PID ${appCrashes[0].pid}` : critical ? `发现 ${critical} 类确认崩溃或 ANR 证据` : `未发现确认崩溃或 ANR${diagnosis.warning ? '；发现已捕获的警告/异常' : ''}`;
  const hints = { 'Java 崩溃': '未捕获的 Java 或 Kotlin 异常，通常可从 FATAL EXCEPTION 和 AndroidRuntime 找到完整堆栈。', 'Native 崩溃': 'C/C++、Flutter 引擎或系统库层异常，常见标记是 Fatal signal、SIGSEGV、SIGABRT。', 'ANR': '应用主线程或输入分发长时间无响应；系统可能随后终止应用。', 'OOM': '内存分配失败；只有导致未捕获退出的 OutOfMemoryError 才作为确认故障。', '应用警告（非崩溃）': '应用或 SDK 已捕获并记录的异常。它可能影响功能，但不等同于进程已崩溃。', 'dumpsys activity exit-info': 'Android 的历史进程退出记录，可能包含退出时间、原因和 PID；设备或 ROM 可能限制访问。', '崩溃上下文': '确认崩溃标记前后保留的定位片段；完整内容仍可在原始 Logcat 查看。', 'crash 缓冲区': 'Android logd 的 crash 专用缓冲区，通常比主缓冲区更聚焦于致命问题。', 'tombstone 线索': 'Native 崩溃转储相关日志线索；完整 tombstone 在真机上常受权限保护。', 'ANR 线索': '来自 ActivityManager 或 InputDispatcher 的无响应相关记录。' };
  const section = (title, content) => `<section class="diagnostic-section"><h2 title="${escapeHtml(hints[title] || '本次采集的原始诊断数据。')}">${escapeHtml(title)}</h2><div class="diagnostic-prewrap"><button class="button" type="button" data-copy-section title="复制此日志块">复制</button><pre>${escapeHtml(content || '未发现')}</pre></div></section>`;
  const panel = (id, title, content, hidden = false) => `<div data-diagnostic-panel="${id}" class="${hidden ? 'hidden' : ''}"><div class="diagnostic-panel-head"><strong>${escapeHtml(title)}</strong></div>${content}</div>`;
  $('#log-recovery-output').innerHTML = `<div class="diagnostic-summary ${critical ? 'critical' : 'clear'}" title="只依据 FATAL EXCEPTION、Native signal、ANR 和 OutOfMemoryError 判定。普通 W 级异常或 SDK 已捕获异常不会被判定为崩溃。"><strong>${escapeHtml(status)}</strong><span title="本次从设备环形缓冲区读取的总量；历史日志可能已被后续日志覆盖。">采集：最近 ${escapeHtml(result.limit)} 行 · main + system + crash</span></div><div class="diagnostic-tabs"><button data-diagnostic-tab="summary" class="active" title="按规则汇总 Java、Native、ANR、OOM 与一般应用警告，先判断是否存在确认故障。">诊断结论</button><button data-diagnostic-tab="exit" title="读取 Android 记录的应用历史退出原因。不同 Android 版本、ROM 与权限可能不提供该数据。">退出记录</button><button data-diagnostic-tab="evidence" title="只显示与确认崩溃、ANR、Native tombstone 相关的日志片段和上下文，便于定位。">关键证据</button><button data-diagnostic-tab="raw" title="完整保留本次采集到的 main、system、crash 缓冲区内容，不按诊断规则删减。">原始 Logcat</button></div>${panel('summary', '诊断结论', `${section('Java 崩溃', diagnosis.java)}${section('Native 崩溃', diagnosis.native)}${section('ANR', diagnosis.anr)}${section('OOM', diagnosis.oom)}${section('应用警告（非崩溃）', diagnosis.warning)}`)}${panel('exit', '退出记录', section('dumpsys activity exit-info', result.exitInfo), true)}${panel('evidence', '关键证据', `${section('崩溃上下文', diagnosis.evidence)}${section('crash 缓冲区', result.crashBuffer)}${section('tombstone 线索', result.tombstoneClues)}${section('ANR 线索', result.anrClues)}`, true)}${panel('raw', '原始 Logcat', section(`完整 Logcat：最近 ${result.limit} 行`, result.rawLogcat), true)}`;
  $('#log-recovery-output').querySelectorAll('[data-diagnostic-tab]').forEach((button) => button.onclick = () => {
    const tab = button.dataset.diagnosticTab;
    $('#log-recovery-output').querySelectorAll('[data-diagnostic-tab]').forEach((item) => item.classList.toggle('active', item === button));
    $('#log-recovery-output').querySelectorAll('[data-diagnostic-panel]').forEach((panel) => panel.classList.toggle('hidden', panel.dataset.diagnosticPanel !== tab));
  });
  $('#log-recovery-output').querySelectorAll('[data-copy-section]').forEach((button) => button.onclick = async () => {
    const original = button.textContent; const text = button.parentElement.querySelector('pre').textContent;
    try { await navigator.clipboard.writeText(text); button.textContent = '已复制'; } catch (_) { button.textContent = '复制失败'; }
    setTimeout(() => { button.textContent = original; }, 1400);
  });
}

