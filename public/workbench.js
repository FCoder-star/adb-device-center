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
