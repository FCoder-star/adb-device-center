$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-databases" class="app-debug-content hidden">
    <div class="tool-head">
      <strong>SQLite 数据库（只读）</strong>
      <div class="app-toolbar" style="margin:0">
        <button class="button" type="button" id="db-refresh">刷新列表</button>
        <button class="button" type="button" id="db-export-raw" disabled>导出 .db</button>
        <button class="button" type="button" id="db-export-csv" disabled>导出表 CSV</button>
      </div>
    </div>
    <p class="description">通过 run-as 只读查看 debuggable 应用的 databases/ 下明文 SQLite 数据库，支持表结构、分页预览与导出。</p>
    <p role="status" id="db-status"></p>
    <div id="db-files" class="app-toolbar"></div>
    <div id="db-tables" class="app-toolbar"></div>
    <div id="db-schema" class="db-schema hidden"></div>
    <div id="db-pager" class="app-toolbar hidden">
      <button class="button" type="button" id="db-prev">上一页</button>
      <span id="db-page-info" class="tag"></span>
      <button class="button" type="button" id="db-next">下一页</button>
    </div>
    <div id="db-grid" class="db-grid"></div>
  </section>`);

const dbState = { db: '', table: '', offset: 0, limit: 50, totalRows: 0 };

function resetDbView(message = '') {
  dbState.db = '';
  dbState.table = '';
  dbState.offset = 0;
  dbState.totalRows = 0;
  $('#db-files').replaceChildren();
  $('#db-tables').replaceChildren();
  $('#db-schema').classList.add('hidden');
  $('#db-schema').replaceChildren();
  $('#db-pager').classList.add('hidden');
  $('#db-grid').replaceChildren();
  $('#db-export-raw').disabled = true;
  $('#db-export-csv').disabled = true;
  if (message) $('#db-status').textContent = message;
}

async function loadDatabases() {
  const request = beginTargetRequest('databases');
  beginTargetRequest('database-tables');
  beginTargetRequest('database-rows');
  resetDbView('正在读取数据库列表…');
  if (!request.serial || !request.packageName) {
    $('#db-status').textContent = '请先在页面顶部选择 Android 设备与目标应用。';
    return;
  }
  if (isIosDevice()) {
    $('#db-status').textContent = 'SQLite run-as 查看仅支持 Android debuggable 应用；iOS 模拟器请在「文件推送与下载」访问沙盒目录。';
    return;
  }
  const base = `/api/devices/${encodeURIComponent(request.serial)}/apps/${encodeURIComponent(request.packageName)}/databases`;
  try {
    const data = await api(base, { signal: request.signal });
    if (!request.current()) return;
    if (!data.available) {
      $('#db-status').textContent = data.reason || '当前应用不可使用 run-as。';
      return;
    }
    const files = Array.isArray(data.files) ? data.files : [];
    if (!files.length) {
      $('#db-status').textContent = '未发现 databases/ 下的 SQLite 数据库文件。';
      return;
    }
    $('#db-status').textContent = `发现 ${files.length} 个数据库文件，点击查看数据表`;
    const host = $('#db-files');
    for (const item of files) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button';
      btn.textContent = item.name + (item.hasWal ? ' (WAL)' : '');
      btn.onclick = () => selectDatabase(request, base, item.name, btn);
      host.append(btn);
    }
  } catch (error) {
    if (request.current()) $('#db-status').textContent = error.message;
  }
}

async function selectDatabase(targetRequest, base, dbName, clickedBtn) {
  if (!targetRequest.current()) return;
  for (const el of $('#db-files').children) el.classList.remove('primary');
  clickedBtn.classList.add('primary');
  dbState.db = dbName;
  dbState.table = '';
  dbState.offset = 0;
  $('#db-tables').replaceChildren();
  $('#db-schema').classList.add('hidden');
  $('#db-pager').classList.add('hidden');
  $('#db-grid').replaceChildren();
  $('#db-export-raw').disabled = false;
  $('#db-export-csv').disabled = true;
  const req = beginTargetRequest('database-tables');
  $('#db-status').textContent = `正在读取 ${dbName} 的表结构…`;
  try {
    const data = await api(`${base}/${encodeURIComponent(dbName)}/tables`, { signal: req.signal });
    if (!targetRequest.current() || !req.current()) return;
    const tables = Array.isArray(data.tables) ? data.tables : [];
    if (!tables.length) {
      $('#db-status').textContent = `${dbName} 中未发现用户数据表。`;
      return;
    }
    $('#db-status').textContent = `${dbName} · 共 ${tables.length} 张表`;
    const host = $('#db-tables');
    for (const table of tables) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button';
      btn.textContent = `${table.name} (${table.rowCount})`;
      btn.onclick = () => {
        for (const el of host.children) el.classList.remove('primary');
        btn.classList.add('primary');
        dbState.table = table.name;
        dbState.offset = 0;
        loadDatabaseRows(targetRequest, base);
      };
      host.append(btn);
    }
    host.firstChild?.click();
  } catch (error) {
    if (targetRequest.current() && req.current()) $('#db-status').textContent = error.message;
  }
}

async function loadDatabaseRows(targetRequest, base) {
  if (!targetRequest.current() || !dbState.db || !dbState.table) return;
  const req = beginTargetRequest('database-rows');
  $('#db-status').textContent = `正在查询 ${dbState.table}…`;
  try {
    const url = `${base}/${encodeURIComponent(dbState.db)}/tables/${encodeURIComponent(dbState.table)}?limit=${dbState.limit}&offset=${dbState.offset}`;
    const data = await api(url, { signal: req.signal });
    if (!targetRequest.current() || !req.current()) return;
    dbState.totalRows = Number(data.totalRows) || 0;
    $('#db-export-csv').disabled = false;
    const schema = $('#db-schema');
    schema.classList.remove('hidden');
    schema.innerHTML = '<strong>表结构：</strong>' + (data.columns || []).map((c) =>
      `<span class="tag">${escapeHtml(c.name)}${c.type ? ' : ' + escapeHtml(c.type) : ''}${c.pk ? ' PK' : ''}</span>`
    ).join(' ');

    const pager = $('#db-pager');
    pager.classList.remove('hidden');
    const start = dbState.totalRows ? dbState.offset + 1 : 0;
    const end = Math.min(dbState.totalRows, dbState.offset + (data.rows?.length || 0));
    $('#db-page-info').textContent = `第 ${start}–${end} 行 / 共 ${dbState.totalRows} 行`;
    $('#db-prev').disabled = dbState.offset <= 0;
    $('#db-next').disabled = dbState.offset + dbState.limit >= dbState.totalRows;

    const cols = data.columnNames || [];
    const rows = data.rows || [];
    const grid = $('#db-grid');
    if (!rows.length) {
      grid.innerHTML = '<div class="empty">当前页无数据。</div>';
    } else {
      const head = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
      const body = rows.map((row) => '<tr>' + cols.map((c) => {
        const val = row[c] == null ? 'NULL' : String(row[c]);
        return `<td title="${escapeHtml(val)}">${escapeHtml(val.length > 160 ? val.slice(0, 160) + '…' : val)}</td>`;
      }).join('') + '</tr>').join('');
      grid.innerHTML = `<table class="db-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    }
    $('#db-status').textContent = `${dbState.db} → ${dbState.table}（只读）`;
  } catch (error) {
    if (targetRequest.current() && req.current()) $('#db-status').textContent = error.message;
  }
}

$('#db-refresh').onclick = loadDatabases;
$('#db-prev').onclick = () => {
  if (dbState.offset <= 0) return;
  dbState.offset = Math.max(0, dbState.offset - dbState.limit);
  const serial = state.selectedSerial, pkg = state.logPackage;
  if (serial && pkg) loadDatabaseRows(beginTargetRequest('databases-nav'), `/api/devices/${encodeURIComponent(serial)}/apps/${encodeURIComponent(pkg)}/databases`);
};
$('#db-next').onclick = () => {
  if (dbState.offset + dbState.limit >= dbState.totalRows) return;
  dbState.offset += dbState.limit;
  const serial = state.selectedSerial, pkg = state.logPackage;
  if (serial && pkg) loadDatabaseRows(beginTargetRequest('databases-nav'), `/api/devices/${encodeURIComponent(serial)}/apps/${encodeURIComponent(pkg)}/databases`);
};
$('#db-export-raw').onclick = async () => {
  if (!state.selectedSerial || !state.logPackage || !dbState.db) return;
  const url = `/api/devices/${encodeURIComponent(state.selectedSerial)}/apps/${encodeURIComponent(state.logPackage)}/databases/${encodeURIComponent(dbState.db)}/export?format=db`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(await readErrorMessage(res, '导出数据库失败'));
    await saveBlobDownload(await res.blob(), dbState.db);
    $('#db-status').textContent = '已导出 ' + dbState.db;
  } catch (error) { $('#db-status').textContent = error.message; }
};
$('#db-export-csv').onclick = async () => {
  if (!state.selectedSerial || !state.logPackage || !dbState.db || !dbState.table) return;
  const url = `/api/devices/${encodeURIComponent(state.selectedSerial)}/apps/${encodeURIComponent(state.logPackage)}/databases/${encodeURIComponent(dbState.db)}/export?format=csv&table=${encodeURIComponent(dbState.table)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(await readErrorMessage(res, '导出 CSV 失败'));
    await saveBlobDownload(await res.blob(), `${dbState.db}-${dbState.table}.csv`);
    $('#db-status').textContent = `已导出 ${dbState.table}.csv`;
  } catch (error) { $('#db-status').textContent = error.message; }
};

window.addEventListener('workspace-tab', (event) => {
  if (event.detail === 'databases') loadDatabases();
});
onTargetChange(() => {
  const panel = $('#app-tab-databases');
  if (panel && !panel.classList.contains('hidden') && !$('#app-debug-panel').classList.contains('hidden')) {
    loadDatabases();
  } else {
    resetDbView('目标已切换，请重新读取。');
  }
});
