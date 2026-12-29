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
