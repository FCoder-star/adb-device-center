const benchTools = new Map();
function benchTool(name, title, description, render) {
  const panel = document.createElement('section');
  panel.id = 'app-tab-' + name;
  panel.className = 'app-debug-content bench hidden';
  $('#app-debug-panel').append(panel);
  benchTools.set(name, () => {
    panel.innerHTML = `<div class="tool-head"><strong>${title}</strong><button class="button">刷新</button></div>
      <p class="description">${description}</p><div role="status"></div><div class="bench-body"></div>`;
    panel.querySelector('button').onclick = benchTools.get(name);
    const status = panel.querySelector('[role=status]');
    const body = panel.querySelector('.bench-body');
    if (!state.selectedSerial || isIosDevice()) { status.textContent = '请先连接 Android 设备'; return; }
    const serial = state.selectedSerial;
    async function send(action, params = {}, done = () => {}) {
      if (!status.isConnected || serial !== state.selectedSerial || body.inert) return;
      body.inert = true;
      status.textContent = '正在处理…';
      try {
        const data = await api('/api/workbench', {method:'POST', body: JSON.stringify({...params, serial, action})});
        if (!status.isConnected || serial !== state.selectedSerial) return;
        status.textContent = '';
        await done(data);
      } catch (error) { status.textContent = error.message; }
      finally { body.inert = false; }
    }
    render(body, send, status);
  });
}
window.addEventListener('workspace-tab', event => benchTools.get(event.detail)?.());
onTargetChange(() => {
  for (const [name, render] of benchTools) {
    const panel = $('#app-tab-' + name);
    if (!panel.classList.contains('hidden') && !$('#app-debug-panel').classList.contains('hidden')) render();
    else panel.replaceChildren();
  }
});
function benchFields(body, fields) {
  for (const [label, value] of Object.entries(fields)) {
    const row = document.createElement('div');
    row.className = 'bench-row';
    row.innerHTML = `<span>${escapeHtml(label)}</span><code>${escapeHtml(value || '—')}</code><button class="button">复制</button>`;
    row.querySelector('button').onclick = async event => {
      const button = event.currentTarget;
      try { await copyTextToClipboard(String(value ?? '')); button.textContent = '已复制'; }
      catch (_) { button.textContent = '请手动复制'; }
    };
    body.append(row);
  }
}

benchTool('foreground', '当前页面 Activity', '切换手机页面后点击刷新，即可复制当前组件。', (body, send) => {
  send('foreground', {}, data => benchFields(body, data));
});

benchTool('apk-info', '应用详情与提取', '从顶部选择目标应用。拆分安装时请分别保存所有 APK。', (body, send, status) => {
  const pkg = state.logPackage;
  if (!pkg) { status.textContent = '请选择目标应用'; return; }
  send('apk-info', {package:pkg}, data => {
    benchFields(body, data.fields);
    for (const file of data.paths) {
      const row = document.createElement('div');
      row.className = 'bench-row';
      row.innerHTML = `<code>${escapeHtml(file)}</code><button class="button">提取 APK</button>`;
      const button = row.querySelector('button');
      button.disabled = !file.startsWith('/data/app/');
      button.onclick = async () => {
        button.disabled = true;
        status.textContent = '正在提取…';
        try {
          const result = await fetch('/api/workbench', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'apk-save',serial:state.selectedSerial,package:pkg,file})});
          if (!result.ok) throw new Error(await readErrorMessage(result,'提取失败'));
          const blob = await result.blob();
          if (!body.isConnected) return;
          await saveBlobDownload(blob, pkg + '-' + file.split('/').pop());
          status.textContent = '已导出 ' + file.split('/').pop();
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
      };
      body.append(row);
    }
  });
});

function benchButton(parent, label, click) {
  const button = document.createElement('button');
  button.className = 'button';
  button.type = 'button';
  button.textContent = label;
  button.onclick = click;
  parent.append(button);
  return button;
}

benchTool('explorer', '文件管理器', '浏览共享存储。点文件名下载，目录仅在为空时可删除。', (body, send, status) => {
  const base = '/api/devices/' + encodeURIComponent(state.selectedSerial) + '/files/';
  function openDir(dir, params = {}) {
    send('explorer', {dir,...params}, ({entries,parent}) => {
      body.innerHTML = '<div class="bench-row"><code></code><input type="search" placeholder="筛选文件"><input type="file" hidden></div>';
      const bar = body.firstChild;
      bar.querySelector('code').textContent = dir;
      if (parent) benchButton(bar, '上一级', () => openDir(parent));
      benchButton(bar, '新建文件夹', () => {
        const name = prompt('新文件夹名称');
        if (name) openDir(dir, {op:'mkdir', name});
      });
      const picker = bar.querySelector('[type=file]');
      benchButton(bar, '上传', () => picker.click());
      picker.onchange = async () => {
        const file = picker.files[0];
        if (!file || (entries.some(e => e.name === file.name) && !confirm('覆盖 ' + file.name + '？'))) return;
        status.textContent = '上传中…';
        body.inert = true;
        try {
          await api(base + 'push', {method:'POST', headers:{'X-Remote-Path-Encoded':encodeURIComponent(dir + '/' + file.name)}, body:file});
          body.inert = false;
          openDir(dir);
        } catch (e) { status.textContent = e.message; body.inert = false; }
      };
      const list = document.createElement('div');
      list.className = 'bench-body';
      body.append(list);
      const filter = bar.querySelector('[type=search]');
      filter.oninput = () => {
        list.replaceChildren();
        for (const {name,path,isDirectory} of entries) {
          if (!name.toLowerCase().includes(filter.value.toLowerCase())) continue;
          const row = document.createElement('div');
          row.className = 'bench-row';
          benchButton(row, (isDirectory ? '▸ ' : '↓ ') + name, async () => {
            if (isDirectory) return openDir(path);
            try {
              status.textContent = '下载中…';
              const response = await fetch(base + 'pull?' + new URLSearchParams({path}));
              if (!response.ok) throw new Error(await readErrorMessage(response,'下载失败'));
              const blob = await response.blob();
              if (row.isConnected) await saveBlobDownload(blob, name);
              status.textContent = '';
            } catch (e) { status.textContent = e.message; }
          });
          benchButton(row, '重命名', () => {
            const to = prompt('新名称', name);
            if (to && to !== name) openDir(dir, {op:'rename',name,to});
          });
          benchButton(row, '删除', () => {
            if (confirm('永久删除 ' + path + '？无法撤销。')) openDir(dir, {op:isDirectory?'rmdir':'delete',name});
          });
          list.append(row);
        }
        if (!list.childElementCount) list.textContent = entries.length ? '无匹配结果' : '空目录';
      };
      filter.oninput();
    });
  }
  openDir('/sdcard');
});

benchTool('ports', 'ADB 端口转发', '仅支持 TCP，已有映射不会被覆盖。只向可信设备开放本地服务。', (body, send) => {
  const directions = {forward:'电脑 → 手机',reverse:'手机 → 电脑'};
  function refresh(params = {}) {
    send('ports', params, rows => {
      body.innerHTML = `<form class="bench-row"><select aria-label="转发方向"><option value="forward">电脑 → 手机</option><option value="reverse">手机 → 电脑</option></select>
        <input type="number" min="1" max="65535" required placeholder="监听端口"> → <input type="number" min="1" max="65535" required placeholder="目标端口"><button class="button primary">添加映射</button></form>`;
      body.firstChild.onsubmit = event => {
        event.preventDefault();
        const [mode,from,to] = event.target.elements;
        refresh({mode:mode.value,from:from.value,to:to.value});
      };
      if (!rows.length) body.insertAdjacentHTML('beforeend','<p>当前设备暂无 TCP 映射</p>');
      for (const item of rows) {
        const row = document.createElement('div');
        row.className = 'bench-row';
        row.textContent = directions[item.mode] + '　' + item.from + ' → ' + item.to;
        benchButton(row, '移除', () => { if (confirm('移除此映射？')) refresh({...item,remove:true}); });
        body.append(row);
      }
    });
  }
  refresh();
});

benchTool('tuning', '系统参数快捷调节', '修改会保留在设备上。每次只应用一项，写入后自动回读。', (body, send) => {
  function refresh(params = {}) {
    send('tuning', params, rows => {
      body.replaceChildren();
      for (const {key,label,choices,current} of rows) {
        const row = document.createElement('div');
        row.className = 'bench-row';
        const format = n => !Number.isFinite(Number(n)) ? '系统默认' : key === 'show_touches' ? (n === '1' ? '开启' : '关闭') : key === 'screen_off_timeout' ? n / 1000 + ' 秒' : n + '×';
        row.innerHTML = `<span>${escapeHtml(label)}</span><code>当前 ${escapeHtml(format(current))}</code><select aria-label="${escapeHtml(label)}"></select>`;
        const select = row.querySelector('select');
        select.add(new Option('选择新值',''));
        choices.forEach(n => select.add(new Option(format(n),n)));
        const button = benchButton(row, '应用', () => refresh({key,value:select.value}));
        button.disabled = true;
        select.onchange = () => { button.disabled = !select.value || Number(select.value) === Number(current); };
        body.append(row);
      }
    });
  }
  refresh();
});

benchTool('network', 'Wi-Fi 与网络诊断', '检测通过无线接口分别 ping 1.1.1.1 和 example.com。域名解析使用设备当前 DNS，超时不一定代表断网。', (body, send) => {
  function refresh(probe) {
    send('network', {probe}, fields => {
      body.replaceChildren();
      benchButton(body, '检测 IP 与域名连通性', () => refresh(true));
      benchFields(body, fields);
    });
  }
  refresh(false);
});

$('#open-feature-search').onclick = openFeatureSearch;
document.body.insertAdjacentHTML('beforeend', `
  <dialog id="feature-search" class="tool-dialog" aria-label="搜索功能">
    <div class="bench-row"><input type="search" placeholder="搜索功能、工具或硬件项目" aria-label="搜索功能"><button class="button">关闭</button></div>
    <div class="bench-body"></div>
  </dialog>`);
const searchDialog = $('#feature-search');
function openFeatureSearch() {
  const input = searchDialog.querySelector('input');
  const list = searchDialog.querySelector('.bench-body');
  const targets = [...document.querySelectorAll('#show-connections,#show-emulators,#show-device-home,[data-side-app-tab],.device-command-card,[data-local-tool]')];
  let index = 0;
  function highlight() {
    [...list.children].forEach((el,i) => el.classList.toggle('primary', i === index));
    list.children[index]?.scrollIntoView({block:'nearest'});
  }
  input.oninput = () => {
    list.replaceChildren();
    index = 0;
    for (const target of targets) {
      if (target.classList.contains('hidden') || target.disabled || target.closest('.sidebar-group.hidden')) continue;
      const group = sidebarGroups.find(g => g.menu === target.closest('nav')?.id)?.label;
      const name = target.querySelector('strong')?.textContent || target.title || target.textContent.trim();
      const label = group ? group + '　/　' + name : name;
      if (!input.value.trim().toLowerCase().split(/\s+/).every(word => label.toLowerCase().includes(word))) continue;
      benchButton(list, label, () => { searchDialog.close(); target.click(); });
    }
    if (!list.childElementCount) list.textContent = '没有匹配的功能';
    highlight();
  };
  input.onkeydown = event => {
    if (event.isComposing || !list.childElementCount) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      list.children[index].click();
    }
    if (['ArrowUp','ArrowDown'].includes(event.key)) {
      event.preventDefault();
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + list.childElementCount) % list.childElementCount;
      highlight();
    }
  };
  searchDialog.querySelector('button').onclick = () => searchDialog.close();
  input.value = '';
  searchDialog.showModal();
  input.focus();
  input.oninput();
}
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !$('dialog[open]')) {
    event.preventDefault();
    openFeatureSearch();
  }
});
onTargetChange(() => searchDialog.close());

function localTool(id, title, eyebrow, content) {
  const tab = document.createElement('section');
  tab.id = 'app-tab-' + id;
  tab.className = 'app-debug-content hidden';
  tab.innerHTML = `<div id="${id}" class="local-page"><div class="tool-head"></div><div class="bench-body">${content}</div></div>`;
  $('#app-debug-panel').append(tab);
  const page = tab.firstElementChild;
  const launch = benchButton($('#home-menu'), title, () => openLocalPage(id));
  launch.id = 'show-' + id;
  if (navIcons[id]) labelSidebarItem(launch, id, title);
  launch.dataset.localTool = id;
  launch.dataset.eyebrow = eyebrow;
  launch.className = 'emulator-link';
  let active = false;
  const observer = new MutationObserver(() => {
    const visible = !tab.classList.contains('hidden') && !$('#app-debug-panel').classList.contains('hidden');
    if (active && !visible) page.dispatchEvent(new Event('pageleave'));
    active = visible;
  });
  for (const node of [tab, $('#app-debug-panel')]) observer.observe(node, {attributes:true, attributeFilter:['class']});
  return page;
}
function openLocalPage(tab) {
  for (const id of ['welcome', 'device-command-home', 'command-panel', 'emulator-panel']) $('#' + id).classList.add('hidden');
  $('#app-debug-panel').classList.remove('hidden');
  $('#app-debug-device').textContent = '本地处理 · 无需设备';
  selectAppTab(tab);
  $('.workspace').scrollTop = 0;
}
$('#show-utilities').onclick = () => openLocalPage('utilities');
$('#app-debug-panel').insertAdjacentHTML('beforeend', `
<section id="app-tab-utilities" class="app-debug-content hidden">
  <div id="utilities" class="bench-body">
  <div class="utility-modes" role="radiogroup" aria-label="转换方式">
    ${[
      ['pretty', 'JSON 格式化'], ['min', 'JSON 压缩'],
      ['url', 'URL 编码'], ['decode', 'URL 解码'],
      ['base', 'Base64 编码'], ['unbase', 'Base64 解码'],
      ['date', '时间戳 → 日期'], ['stamp', '日期 → 时间戳'],
    ].map(([key, label]) => `
      <label><input type="radio" name="utility-mode" value="${key}" ${key === 'pretty' ? 'checked' : ''}><span>${label}</span></label>
    `).join('')}
  </div>
  <textarea class="tool-textarea" aria-label="输入" placeholder="输入内容，仅在本地处理" spellcheck="false"></textarea>
  <div class="app-toolbar"><button class="button primary">转换</button><button class="button">复制结果</button><button class="button">清空</button></div>
  <textarea readonly class="tool-textarea" aria-label="结果" placeholder="转换结果"></textarea><div role="status"></div>
  </div>
</section>`);
const utilities = $('#utilities');
{
  const [source, result] = utilities.querySelectorAll('textarea');
  const [convert, copy, clear] = utilities.querySelectorAll('.app-toolbar button');
  const status = utilities.querySelector('[role=status]');
  const modes = utilities.querySelector('.utility-modes');
  const mode = () => modes.querySelector(':checked').value;
  const operations = {
    pretty: s => JSON.stringify(JSON.parse(s), null, 2),
    min: s => JSON.stringify(JSON.parse(s)),
    url: encodeURIComponent, decode: decodeURIComponent,
    base: s => btoa(Array.from(new TextEncoder().encode(s), n => String.fromCharCode(n)).join('')),
    unbase: s => new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(s), c => c.charCodeAt(0))),
    date: s => {
      if (!/^-?\d{1,13}$/.test(s.trim())) throw new Error('请输入秒或毫秒时间戳');
      const date = new Date(Number(s) * (Math.abs(Number(s)) < 1e11 ? 1000 : 1));
      return date.toLocaleString() + '\n' + date.toISOString();
    },
    stamp: s => {
      const ms = Date.parse(s);
      if (!Number.isFinite(ms)) throw new Error('请输入有效日期，例如 2026-01-01T00:00:00Z');
      return String(ms);
    },
  };
  source.oninput = () => { result.value = status.textContent = ''; };
  modes.onchange = () => {
    source.oninput();
    source.placeholder = ({
      date: '输入秒或毫秒时间戳',
      stamp: '输入日期，输出毫秒时间戳',
      base: '输入 UTF-8 文本',
      unbase: '输入 Base64，解码为 UTF-8 文本',
    })[mode()] || '输入内容，仅在本地处理';
  };
  convert.onclick = () => {
    source.oninput();
    try { result.value = operations[mode()](source.value); }
    catch (e) { status.textContent = '转换失败 · ' + e.message; }
  };
  copy.onclick = async () => {
    if (!result.value) return;
    try { await copyTextToClipboard(result.value); status.textContent = '已复制'; }
    catch (_) { result.select(); status.textContent = '请手动复制'; }
  };
  clear.onclick = () => { source.value = ''; source.oninput(); source.focus(); };
}

const preferencesPage = localTool('center-preferences','应用设置中心','PREFERENCES',`
  <label class="bench-row">设备自动识别<select name="interval">
    <option value="5">每 5 秒</option><option value="10">每 10 秒</option><option value="30">每 30 秒</option><option value="0">仅手动刷新</option>
  </select></label>
  <label class="bench-row"><input type="checkbox" name="compact"> 紧凑侧栏</label>
  <label class="bench-row"><input type="checkbox" name="reduce"> 减少界面动效</label>
  <p class="description">仅影响此电脑上的 Device Center，不修改手机设置。</p>
  <div class="app-toolbar"><button class="button primary">保存设置</button><button class="button">恢复默认</button></div>
  <div role="status"></div>`);
{
  const key = 'device-center.preferences.v1';
  const interval = preferencesPage.querySelector('select');
  const [compact, reduce] = preferencesPage.querySelectorAll('input');
  const [save, reset] = preferencesPage.querySelectorAll('.app-toolbar button');
  const status = preferencesPage.querySelector('[role=status]');
  function applyPreferences(prefs) {
    interval.value = ['0','5','10','30'].includes(prefs?.interval) ? prefs.interval : '5';
    compact.checked = prefs?.compact === true;
    reduce.checked = prefs?.reduce === true;
    document.body.classList.toggle('compact-sidebar', compact.checked);
    document.body.classList.toggle('reduce-motion', reduce.checked);
    clearInterval(discoveryTimer);
    discoveryTimer = interval.value === '0' ? null : setInterval(checkConnections, Number(interval.value) * 1000);
  }
  function restore() {
    status.textContent = '';
    try { applyPreferences(JSON.parse(localStorage.getItem(key))); }
    catch (_) { applyPreferences({}); status.textContent = '本地设置不可用，已使用默认值'; }
  }
  function persist(prefs) {
    applyPreferences(prefs);
    try {
      localStorage.setItem(key, JSON.stringify(prefs));
      status.textContent = '已保存并生效';
    } catch (_) { status.textContent = '无法持久保存，仅当前窗口生效'; }
  }
  restore();
  preferencesPage.addEventListener('pageleave', restore);
  preferencesPage.onchange = () => { status.textContent = '更改尚未保存'; };
  save.onclick = () => persist({interval:interval.value, compact:compact.checked, reduce:reduce.checked});
  reset.onclick = () => persist({});
}

benchTool('performance', '实时性能监测', '每 3 秒读取系统统计，显示最近 60 次采样。CPU 为 Android 报告的统计窗口均值。', (body, send, status) => {
  const samples = [];
  let paused = false;
  const bar = document.createElement('div');
  bar.className = 'app-toolbar';
  body.append(bar);
  const pause = benchButton(bar, '暂停采样', () => {
    paused = !paused;
    pause.textContent = paused ? '继续采样' : '暂停采样';
  });
  benchButton(bar, '导出 CSV', () => {
    const rows = samples.map(s => [s.time,s.cpu,s.memory,s.temperature,s.battery].join(','));
    saveBlobDownload(new Blob([['UTC,CPU %,RAM %,Temperature C,Battery %',...rows].join('\n')],{type:'text/csv'}),'performance.csv');
  });
  const charts = Object.entries({cpu:'CPU',memory:'内存',temperature:'电池温度',battery:'电量'}).map(([key,title]) => {
    const row = document.createElement('div');
    row.className = 'bench-row';
    row.innerHTML = `<span>${title}</span><code>—</code><canvas width="600" height="96" style="width:55%;height:76px"></canvas>`;
    body.append(row);
    return {key,row};
  });
  async function sample() {
    if (!body.isConnected || body.closest('.hidden')) return;
    if (!paused && !document.hidden) await send('performance', {}, data => {
      samples.push({...data,time:new Date().toISOString()});
      if (samples.length > 60) samples.shift();
      status.textContent = '最近更新 ' + new Date().toLocaleTimeString();
      for (const {key,row} of charts) {
        row.querySelector('code').textContent = data[key] == null ? '不可用' : data[key].toFixed(1) + (key === 'temperature' ? ' °C' : '%');
        const ctx = row.querySelector('canvas').getContext('2d');
        ctx.clearRect(0,0,600,96);
        ctx.strokeStyle = ctx.fillStyle = '#ffbe65';
        ctx.lineWidth = 3;
        ctx.beginPath();
        samples.forEach((s,i) => {
          if (s[key] == null) return;
          const x = 4 + i * 10, y = 92 - Math.min(100, Math.max(0,s[key])) * .88;
          if (samples[i-1]?.[key] == null) ctx.moveTo(x,y);
          else ctx.lineTo(x,y);
          ctx.fillRect(x-2,y-2,4,4);
        });
        ctx.stroke();
      }
    });
    setTimeout(sample, 3000);
  }
  sample();
});

async function benchScreenshot(serial) {
  const response = await fetch('/api/devices/' + encodeURIComponent(serial) + '/screenshot', {cache:'no-store'});
  if (!response.ok) throw new Error(await readErrorMessage(response,'截图失败'));
  const url = URL.createObjectURL(await response.blob());
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

const gestureScripts = new Map();
function formatAutomationStep(step) {
  if (step.type === 'wait-node') {
    const modeLabel = { any: '任意属性', text: '文本', resourceId: '资源 ID', desc: '描述' }[step.matchBy] || '任意属性';
    return '等待控件 [' + modeLabel + '] "' + step.query + '"（' + (step.timeoutSec || 10) + 's' + (step.tapOnMatch ? ' · 出现后点击' : '') + '）';
  }
  if (step.type === 'wait') {
    const sec = Number(((step.ms || 1000) / 1000).toFixed(1));
    return '等待 ' + sec + ' 秒';
  }
  return ({ tap: '点击', swipe: '滑动 / 长按', back: '返回', home: '主页' })[step.type] +
    (step.x == null ? '' : ' (' + step.x + ', ' + step.y + ')') +
    (step.endX == null ? '' : ' → (' + step.endX + ', ' + step.endY + ')');
}
function findLayoutNodeMatch(xml, step) {
  const tree = new DOMParser().parseFromString(xml, 'application/xml');
  const needle = String(step.query || '').trim().toLowerCase();
  if (!needle) return null;
  for (const node of tree.querySelectorAll('node')) {
    const attr = name => node.getAttribute(name) || '';
    const hidden = attr('password') === 'true';
    const text = hidden ? '' : attr('text');
    const resourceId = attr('resource-id');
    const desc = hidden ? '' : attr('content-desc');
    const hay = step.matchBy === 'text' ? text
      : step.matchBy === 'resourceId' ? resourceId
      : step.matchBy === 'desc' ? desc
      : [text, resourceId, desc].join(' ');
    if (!hay.toLowerCase().includes(needle)) continue;
    const bounds = (attr('bounds').match(/-?\d+/g) || []).map(Number);
    if (bounds.length !== 4 || bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) continue;
    return {
      x: Math.round((bounds[0] + bounds[2]) / 2),
      y: Math.round((bounds[1] + bounds[3]) / 2),
      bounds,
      label: text || desc || resourceId || attr('class'),
    };
  }
  return null;
}

benchTool('automation', '自动化测试', '在下方设备截图上操作即执行并录制。支持保存到本机、JSON 导入导出、等待控件出现及步骤失败自动截图。回放前请恢复起始页面。', (body, send, status) => {
  const serial = state.selectedSerial;
  const steps = gestureScripts.get(serial) || [];
  gestureScripts.set(serial, steps);
  body.innerHTML = `
    <div class="app-toolbar" data-auto-persist>
      <select aria-label="已保存脚本"><option value="">未选择已保存脚本</option></select>
      <input type="text" placeholder="输入脚本名称" maxlength="120" aria-label="脚本名称">
      <button class="button" type="button" data-save-script>保存脚本</button>
      <button class="button" type="button" data-delete-script>删除脚本</button>
      <button class="button" type="button" data-export-script>导出 JSON</button>
      <label class="button">导入 JSON<input type="file" accept=".json,application/json" hidden data-import-script></label>
    </div>
    <div class="app-toolbar" data-auto-actions></div>
    <details class="automation-wait-panel">
      <summary>+ 添加「等待控件」步骤（基于无障碍树）</summary>
      <div class="app-toolbar">
        <select aria-label="匹配属性" data-wait-by>
          <option value="any">文本 / ID / 描述</option>
          <option value="text">文本 (text)</option>
          <option value="resourceId">资源 ID (resource-id)</option>
          <option value="desc">内容描述 (content-desc)</option>
        </select>
        <input type="text" placeholder="输入要等待的文字或资源 ID" maxlength="200" data-wait-query>
        <label class="inline-check">超时(秒)<input type="number" min="1" max="60" value="10" style="width:68px" data-wait-timeout></label>
        <label class="inline-check"><input type="checkbox" data-wait-tap>出现后自动点击</label>
        <button class="button primary" type="button" data-add-wait>加入步骤</button>
      </div>
    </details>
    <div class="bench-split"><div></div><ol class="bench-list"></ol></div>
    <div class="automation-failure hidden" data-failure-box></div>`;

  const persistBar = body.querySelector('[data-auto-persist]');
  const scriptSelect = persistBar.querySelector('select');
  const scriptName = persistBar.querySelector('input[type=text]');
  const bar = body.querySelector('[data-auto-actions]');
  const screen = body.querySelector('.bench-split div');
  const list = body.querySelector('ol');
  const failureBox = body.querySelector('[data-failure-box]');

  let busy = false, cancelled = false, image, selectedIndex = -1, activeIndex = -1;
  let savedScripts = [];
  let failureShotUrl = '';
  const observer = new MutationObserver(() => {
    if (!body.isConnected || body.closest('.hidden')) {
      cancelled = true;
      if (failureShotUrl) { URL.revokeObjectURL(failureShotUrl); failureShotUrl = ''; }
      observer.disconnect();
    }
  });
  observer.observe($('#app-debug-panel'), { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
  const active = () => body.isConnected && !body.closest('.hidden') && state.selectedSerial === serial && !cancelled;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function clearFailure() {
    if (failureShotUrl) { URL.revokeObjectURL(failureShotUrl); failureShotUrl = ''; }
    failureBox.classList.add('hidden');
    failureBox.replaceChildren();
  }

  async function captureFailureSnapshot(stepIndex, step, errorMessage) {
    clearFailure();
    failureBox.classList.remove('hidden');
    const head = document.createElement('div');
    head.className = 'bench-row';
    head.innerHTML = `<strong>第 ${stepIndex + 1} 步失败</strong><code>${escapeHtml(formatAutomationStep(step))}</code><small style="color:var(--red)">${escapeHtml(errorMessage)}</small>`;
    failureBox.append(head);
    try {
      const response = await fetch('/api/devices/' + encodeURIComponent(serial) + '/screenshot', { cache: 'no-store' });
      if (!response.ok || !body.isConnected) return;
      const blob = await response.blob();
      failureShotUrl = URL.createObjectURL(blob);
      const img = document.createElement('img');
      img.src = failureShotUrl;
      img.alt = '步骤失败自动截图';
      img.className = 'automation-failure-img';
      const download = benchButton(failureBox, '下载失败截图', () => saveBlobDownload(blob, 'automation-fail-step-' + (stepIndex + 1) + '.png'));
      failureBox.append(img, download);
    } catch (_) {}
  }

  function redraw() {
    list.replaceChildren();
    steps.forEach((s, idx) => {
      const item = document.createElement('li');
      item.textContent = formatAutomationStep(s);
      item.classList.toggle('selected', idx === selectedIndex);
      item.classList.toggle('running', idx === activeIndex);
      item.onclick = () => {
        if (busy) return;
        selectedIndex = selectedIndex === idx ? -1 : idx;
        redraw();
      };
      list.append(item);
    });
  }

  function renderScriptPicker(keepId = '') {
    scriptSelect.replaceChildren(new Option('未选择已保存脚本', ''));
    for (const item of savedScripts) {
      scriptSelect.add(new Option(item.name + '（' + item.steps.length + ' 步）', item.id));
    }
    if (keepId && savedScripts.some(item => item.id === keepId)) {
      scriptSelect.value = keepId;
    }
  }

  async function loadSavedScripts() {
    try {
      const data = await api('/api/local/automation-scripts', { headers: { 'X-Device-Center-Local': '1' } });
      if (!body.isConnected) return;
      savedScripts = Array.isArray(data.scripts) ? data.scripts : [];
      renderScriptPicker(scriptSelect.value);
    } catch (_) {}
  }

  async function persistSavedScripts(nextScripts, keepId, message) {
    await api('/api/local/automation-scripts', {
      method: 'POST',
      headers: { 'X-Device-Center-Local': '1' },
      body: JSON.stringify({ scripts: nextScripts }),
    });
    savedScripts = nextScripts;
    renderScriptPicker(keepId);
    status.textContent = message;
  }

  scriptSelect.onchange = () => {
    const found = savedScripts.find(item => item.id === scriptSelect.value);
    if (!found || busy) return;
    steps.splice(0, steps.length, ...found.steps.map(step => ({ ...step })));
    scriptName.value = found.name;
    selectedIndex = -1;
    clearFailure();
    redraw();
    status.textContent = '已加载脚本「' + found.name + '」（' + steps.length + ' 步）';
  };

  persistBar.querySelector('[data-save-script]').onclick = async () => {
    if (busy) return;
    const name = scriptName.value.trim();
    if (!name) { status.textContent = '请先输入脚本名称'; return; }
    if (!steps.length) { status.textContent = '当前脚本为空，请先录制或添加步骤'; return; }
    const existing = savedScripts.find(item => item.id === scriptSelect.value || item.name === name);
    const id = existing ? existing.id : createUniqueId();
    const record = { id, name, updatedAt: new Date().toISOString(), steps: steps.map(step => ({ ...step })) };
    const next = existing ? savedScripts.map(item => item.id === id ? record : item) : [...savedScripts, record];
    try {
      await persistSavedScripts(next, id, '已保存脚本「' + name + '」到本机');
    } catch (error) { status.textContent = error.message; }
  };

  persistBar.querySelector('[data-delete-script]').onclick = async () => {
    if (busy) return;
    const found = savedScripts.find(item => item.id === scriptSelect.value);
    if (!found) { status.textContent = '请先选择要删除的已保存脚本'; return; }
    if (!confirm('确认删除已保存脚本「' + found.name + '」？')) return;
    try {
      await persistSavedScripts(savedScripts.filter(item => item.id !== found.id), '', '已删除脚本「' + found.name + '」');
      scriptName.value = '';
    } catch (error) { status.textContent = error.message; }
  };

  persistBar.querySelector('[data-export-script]').onclick = () => {
    if (!steps.length) { status.textContent = '当前脚本为空，无法导出'; return; }
    const name = scriptName.value.trim() || ('automation-' + serial);
    const payload = { version: 1, name, exportedAt: new Date().toISOString(), steps };
    saveBlobDownload(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), name.replace(/[^\w.-]+/g, '_') + '.json');
    status.textContent = '已导出 JSON 脚本';
  };

  const importInput = persistBar.querySelector('[data-import-script]');
  importInput.onchange = async () => {
    const file = importInput.files[0];
    importInput.value = '';
    if (!file || busy) return;
    try {
      const parsed = JSON.parse(await file.text());
      const importedSteps = Array.isArray(parsed) ? parsed : parsed?.steps;
      if (!Array.isArray(importedSteps) || !importedSteps.length) throw new Error('JSON 中缺少有效 steps 数组');
      const allowed = new Set(['tap', 'swipe', 'back', 'home', 'wait', 'wait-node']);
      if (!importedSteps.every(step => step && typeof step === 'object' && allowed.has(step.type))) {
        throw new Error('JSON 中包含不支持的步骤类型');
      }
      steps.splice(0, steps.length, ...importedSteps.map(step => ({ ...step })));
      if (parsed?.name && typeof parsed.name === 'string') scriptName.value = parsed.name;
      selectedIndex = -1;
      clearFailure();
      redraw();
      status.textContent = '已导入 ' + steps.length + ' 步，可直接回放或点击保存脚本';
    } catch (error) { status.textContent = '导入失败：' + error.message; }
  };

  body.querySelector('[data-add-wait]').onclick = () => {
    if (busy) return;
    const matchBy = body.querySelector('[data-wait-by]').value;
    const query = body.querySelector('[data-wait-query]').value.trim();
    const timeoutSec = Math.max(1, Math.min(60, Number(body.querySelector('[data-wait-timeout]').value) || 10));
    const tapOnMatch = body.querySelector('[data-wait-tap]').checked;
    if (!query) { status.textContent = '请输入要等待的文本或资源 ID'; return; }
    steps.push({ type: 'wait-node', matchBy, query, timeoutSec, tapOnMatch });
    body.querySelector('[data-wait-query]').value = '';
    redraw();
    status.textContent = '已添加等待控件步骤 · 共 ' + steps.length + ' 步';
  };

  async function waitForNode(step, stepIdx, total) {
    const timeoutMs = (step.timeoutSec || 10) * 1000;
    const deadline = Date.now() + timeoutMs;
    while (active()) {
      const remain = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      status.textContent = '执行 ' + (stepIdx + 1) + ' / ' + total + ' · 等待控件 "' + step.query + '"（剩余 ' + remain + 's）';
      try {
        const { xml } = await api('/api/workbench', { method: 'POST', body: JSON.stringify({ action: 'layout', serial }) });
        const hit = findLayoutNodeMatch(xml, step);
        if (hit) {
          if (step.tapOnMatch) {
            await api('/api/workbench', { method: 'POST', body: JSON.stringify({ action: 'gesture', type: 'tap', x: hit.x, y: hit.y, serial }) });
            await delay(450);
          }
          return hit;
        }
      } catch (_) {}
      if (Date.now() >= deadline) {
        throw new Error('等待控件超时（' + (step.timeoutSec || 10) + 's）：未找到 "' + step.query + '"');
      }
      await delay(650);
    }
    return null;
  }

  async function perform(sequence, record = false) {
    if (busy) return;
    busy = true;
    cancelled = false;
    activeIndex = -1;
    if (!record && sequence.length) clearFailure();
    status.textContent = '读取画面…';
    let failedStepIndex = -1;
    let failedStep = null;
    try {
      for (const [i, step] of sequence.entries()) {
        if (!active()) break;
        failedStepIndex = i;
        failedStep = step;
        if (!record) { activeIndex = i; redraw(); }
        status.textContent = '执行 ' + (i + 1) + ' / ' + sequence.length;
        if (step.type === 'wait') {
          await delay(step.ms || 1000);
        } else if (step.type === 'wait-node') {
          await waitForNode(step, i, sequence.length);
        } else {
          if (step.width && (image?.naturalWidth !== step.width || image?.naturalHeight !== step.height)) {
            throw new Error('画面尺寸变化，请重新录制');
          }
          await api('/api/workbench', { method: 'POST', body: JSON.stringify({ ...step, action: 'gesture', serial }) });
          await delay(450);
        }
        if (record) { steps.push(step); redraw(); }
        if (!active()) break;
        await capture();
      }
      if (!sequence.length) await capture();
      status.textContent = active() ? '就绪 · 已记录 ' + steps.length + ' 步' : '已停止';
    } catch (error) {
      status.textContent = error.message;
      if (!record && failedStep && active()) {
        await captureFailureSnapshot(failedStepIndex, failedStep, error.message);
      }
    } finally {
      activeIndex = -1;
      busy = false;
      redraw();
    }
  }

  async function capture() {
    image = await benchScreenshot(serial);
    image.className = 'bench-screen';
    image.draggable = false;
    screen.replaceChildren(image);
    let start;
    function point(e) {
      const rect = image.getBoundingClientRect();
      const scale = (offset, size, n) => Math.max(0, Math.min(n - 1, Math.floor(offset * n / size)));
      return [scale(e.clientX - rect.left, rect.width, image.naturalWidth), scale(e.clientY - rect.top, rect.height, image.naturalHeight)];
    }
    image.onpointerdown = e => {
      if (!busy && e.button === 0) { image.setPointerCapture(e.pointerId); start = [...point(e), Date.now()]; }
    };
    image.onpointerup = e => {
      if (!start || busy) return;
      const [x, y, time] = start, [endX, endY] = point(e);
      start = null;
      const ms = Math.min(5000, Date.now() - time);
      const step = { x, y, width: image.naturalWidth, height: image.naturalHeight };
      perform([Math.hypot(x - endX, y - endY) < 12 && ms < 450 ? { ...step, type: 'tap' } : { ...step, type: 'swipe', endX, endY, ms }], true);
    };
  }

  for (const [type, label] of Object.entries({ back: '返回键', home: '主页键', wait: '等待 1 秒' })) {
    benchButton(bar, label, () => perform([{ type }], true));
  }
  benchButton(bar, '更新画面', () => perform([]));
  benchButton(bar, '撤销记录', () => {
    if (!busy) {
      if (selectedIndex >= 0 && selectedIndex < steps.length) {
        steps.splice(selectedIndex, 1);
        selectedIndex = -1;
      } else {
        steps.pop();
      }
      redraw();
    }
  });
  benchButton(bar, '上移', () => {
    if (!busy && selectedIndex > 0) {
      [steps[selectedIndex - 1], steps[selectedIndex]] = [steps[selectedIndex], steps[selectedIndex - 1]];
      selectedIndex--;
      redraw();
    }
  });
  benchButton(bar, '下移', () => {
    if (!busy && selectedIndex >= 0 && selectedIndex < steps.length - 1) {
      [steps[selectedIndex + 1], steps[selectedIndex]] = [steps[selectedIndex], steps[selectedIndex + 1]];
      selectedIndex++;
      redraw();
    }
  });
  benchButton(bar, '清空脚本', () => { if (!busy && confirm('清空当前设备脚本？')) { steps.length = 0; selectedIndex = -1; clearFailure(); redraw(); } });
  benchButton(bar, '回放', () => { if (!busy && steps.length && confirm('将在 ' + serial + ' 实际执行 ' + steps.length + ' 步，请确认页面及操作安全。')) perform([...steps]); });
  benchButton(bar, '停止', () => { cancelled = true; });
  redraw();
  loadSavedScripts();
  perform([]);
});

benchTool('layout', 'UI 布局检查器', '保持手机页面静止，点选截图或搜索控件。仅展示 Android 无障碍树可见的节点。', (body, send, status) => {
  const serial = state.selectedSerial;
  send('layout', {}, async ({xml}) => {
    const tree = new DOMParser().parseFromString(xml,'application/xml');
    const image = await benchScreenshot(serial);
    if (!body.isConnected) return;
    const nodes = [...tree.querySelectorAll('node')].map(node => {
      const attr = name => node.getAttribute(name) || '';
      const hidden = attr('password') === 'true';
      const bounds = (attr('bounds').match(/-?\d+/g) || []).map(Number);
      const [x,y,r,b] = bounds;
      return {x,y,r,b,fields:{
        '类型':attr('class'),'资源 ID':attr('resource-id'),'文本':hidden?'••••':attr('text'),
        '描述':hidden?'••••':attr('content-desc'),'位置':attr('bounds'),'尺寸':(r-x)+' × '+(b-y),
        '可点击':attr('clickable'),'已启用':attr('enabled'),'包名':attr('package'),
      }};
    }).filter(n => n.r>n.x && n.b>n.y);
    if (!nodes.length) throw new Error('当前窗口没有可检查的控件');
    body.innerHTML = '<input type="search" placeholder="查找文字、ID 或控件类型"><div class="bench-split"><div><canvas class="bench-screen"></canvas></div><div class="bench-list"></div></div><div class="bench-body"></div>';
    const canvas = body.querySelector('canvas'), list = body.querySelector('.bench-list'), detail = body.lastChild;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    function select(node) {
      ctx.drawImage(image,0,0);
      ctx.fillStyle = '#ffbe6544';
      ctx.strokeStyle = '#ffad35';
      ctx.lineWidth = Math.max(2,canvas.width/220);
      ctx.fillRect(node.x,node.y,node.r-node.x,node.b-node.y);
      ctx.strokeRect(node.x,node.y,node.r-node.x,node.b-node.y);
      detail.replaceChildren();
      benchFields(detail,node.fields);
      for (const button of list.children) button.classList.toggle('primary',button.value === String(nodes.indexOf(node)));
      list.querySelector('.primary')?.scrollIntoView({block:'nearest'});
    }
    canvas.onclick = e => {
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX-rect.left)*canvas.width/rect.width, y = (e.clientY-rect.top)*canvas.height/rect.height;
      const hit = nodes.slice().reverse().find(n => x>=n.x && x<n.r && y>=n.y && y<n.b);
      if (hit) select(hit);
    };
    const input = body.firstChild;
    input.oninput = () => {
      list.replaceChildren();
      nodes.forEach((n,i) => {
        const f = n.fields;
        if (!Object.values(f).join(' ').toLowerCase().includes(input.value.trim().toLowerCase())) return;
        benchButton(list, (i+1)+' · '+(f['文本'] || f['描述'] || f['资源 ID'] || f['类型']),()=>select(n)).value = i;
      });
      status.textContent = list.childElementCount + ' / ' + nodes.length + ' 个控件';
    };
    input.oninput();
    select(nodes[0]);
  });
});

$('#screenshot-grid').addEventListener('click', event => {
  const id = event.target.closest('[data-edit-shot]')?.dataset.editShot;
  const shot = state.screenshots.find(s => s.id === id);
  if (shot) editScreenshot(shot);
});
async function editScreenshot(shot) {
  const editor = document.createElement('dialog');
  editor.className = 'tool-dialog shot-editor';
  editor.setAttribute('aria-label','截图标注与对比');
  editor.innerHTML = `<div class="app-toolbar">
    <select aria-label="标注方式"><option value="box">矩形</option><option value="pen">画笔</option></select>
    <input type="color" aria-label="颜色" value="#ff3d40">
    <select aria-label="对比截图"><option value="">原图 · 不对比</option></select>
    <input aria-label="分割位置" type="range" min="0" max="100" value="50" hidden>
    </div><p role="status">拖动画框或绘制，选择另一张同尺寸截图进行左右对比。</p>
    <canvas class="bench-screen"></canvas>`;
  document.body.append(editor);
  editor.onclose = () => editor.remove();
  const [mode,compare] = editor.querySelectorAll('select');
  const [color,slider] = editor.querySelectorAll('input');
  const canvas = editor.querySelector('canvas'), ctx = canvas.getContext('2d');
  const bar = editor.firstChild, status = editor.querySelector('p');
  const original = new Image();
  const shapes = [];
  let other, current;
  benchButton(bar,'关闭',()=>editor.close());
  editor.showModal();
  original.src = shot.url;
  try { await original.decode(); } catch (_) { status.textContent = '原图读取失败'; return; }
  canvas.width = original.naturalWidth;
  canvas.height = original.naturalHeight;
  for (const item of state.screenshots) {
    if (item.id !== shot.id) compare.add(new Option(item.serial + ' · ' + item.time.toLocaleTimeString(),item.id));
  }
  function paint() {
    ctx.drawImage(original,0,0);
    const width = Math.max(2,canvas.width/250);
    if (other) {
      const split = canvas.width * slider.value / 100;
      ctx.save();
      ctx.beginPath();
      ctx.rect(split,0,canvas.width-split,canvas.height);
      ctx.clip();
      ctx.drawImage(other,0,0);
      ctx.restore();
      ctx.fillStyle = '#ffbd64';
      ctx.fillRect(split,0,width/2,canvas.height);
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = width;
    for (const shape of shapes) {
      const [x,y] = shape.points[0];
      const [endX,endY] = shape.points[shape.points.length-1];
      ctx.strokeStyle = shape.color;
      if (shape.mode === 'box') ctx.strokeRect(x,y,endX-x,endY-y);
      else {
        ctx.beginPath();
        ctx.moveTo(x,y);
        for (const point of shape.points) ctx.lineTo(...point);
        ctx.stroke();
      }
    }
  }
  compare.onchange = async () => {
    const item = state.screenshots.find(s => s.id === compare.value);
    other = null;
    slider.hidden = true;
    status.textContent = '';
    paint();
    if (!item) return;
    const image = new Image();
    image.src = item.url;
    try {
      await image.decode();
      if (compare.value !== item.id) return;
      if (image.naturalWidth !== canvas.width || image.naturalHeight !== canvas.height) throw new Error('尺寸不同，请选择同尺寸截图');
      other = image;
      slider.hidden = false;
      status.textContent = '左侧为原图，右侧为对比图。拖动滑杆调整分割位置。';
      paint();
    } catch (error) { status.textContent = error.message; compare.value = ''; }
  };
  slider.oninput = paint;
  function point(event) {
    const r = canvas.getBoundingClientRect();
    return [(event.clientX-r.left)*canvas.width/r.width,(event.clientY-r.top)*canvas.height/r.height];
  }
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    current = {mode:mode.value,color:color.value,points:[point(event)]};
    shapes.push(current);
  };
  canvas.onpointermove = event => {
    if (!current) return;
    current.points.push(point(event));
    paint();
  };
  canvas.onpointerup = event => { canvas.onpointermove(event); current = null; };
  canvas.onpointercancel = () => { current = null; };
  benchButton(bar,'撤销',()=>{ shapes.pop(); paint(); });
  benchButton(bar,'导出 PNG',()=>canvas.toBlob(async blob => {
    try { if (!blob) throw new Error('生成失败'); await saveBlobDownload(blob,'device-annotated.png'); }
    catch (error) { status.textContent = error.message; }
  }));
  paint();
}

const profilePage = localTool('device-profiles','设备别名与收藏','DEVICE PROFILES','');
$('#device-actions').append($('[data-local-tool=device-profiles]'));
$('[data-local-tool=device-profiles]').onclick = () => {
  renderDeviceProfiles();
  openLocalPage('device-profiles');
};
function renderDeviceProfiles() {
  const body = profilePage.querySelector('.bench-body');
  body.replaceChildren();
  const serials = new Set([...state.devices.map(d => d.serial), ...deviceProfiles.keys()]);
  if (!serials.size) body.textContent = '连接设备后可添加别名和收藏。';
  for (const serial of serials) {
    const profile = deviceProfiles.get(serial);
    const device = state.devices.find(d => d.serial === serial);
    const row = document.createElement('form');
    row.className = 'bench-row';
    row.innerHTML = `<code></code><input maxlength="40" aria-label="别名" placeholder="输入设备别名">
      <label><input type="checkbox"> 收藏置顶</label><button class="button primary">保存</button><span role="status"></span>`;
    row.firstChild.textContent = (device ? device.model || device.platform : '离线') + ' · ' + serial;
    const [alias,favorite] = row.querySelectorAll('input');
    alias.value = profile?.alias || '';
    favorite.checked = Boolean(profile?.favorite);
    function persist(reset) {
      const entry = {serial,alias:alias.value.trim(),favorite:favorite.checked};
      if (reset || (!entry.alias && !entry.favorite)) deviceProfiles.delete(serial);
      else deviceProfiles.set(serial,entry);
      try { localStorage.setItem(deviceProfilesKey,JSON.stringify([...deviceProfiles.values()])); }
      catch (_) {
        if (profile) deviceProfiles.set(serial,profile);
        else deviceProfiles.delete(serial);
        row.querySelector('[role=status]').textContent = '本地存储不可用';
        return;
      }
      state.devices = orderDevices(state.devices);
      syncGlobalTargets();
      renderConnections();
      renderDeviceProfiles();
      refreshDevices();
    }
    row.onsubmit = event => { event.preventDefault(); persist(false); };
    if (profile) benchButton(row,'重置',()=>persist(true));
    body.append(row);
  }
}
