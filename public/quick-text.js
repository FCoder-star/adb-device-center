// Preset values are loaded from the local service, never bundled with assets.
(() => {
  const headers = { 'X-Device-Center-Local': '1' };
  let groups = [];
  let loaded = false;
  let sensitiveInput = false;
  const grid = $('#quick-text-grid');
  $('.quick-text-presets-head').insertAdjacentHTML('beforeend', '<button id="quick-text-edit" class="button" type="button" disabled>管理快捷输入</button><button id="quick-text-reload" class="button" type="button">重新读取</button>');
  grid.insertAdjacentHTML('afterend', `
    <p id="quick-text-status" class="push-hint" role="status"></p>
    <form id="quick-text-editor" class="quick-text-editor hidden">
      <p class="push-hint">配置仅保存在本机。可按用途分组，密码等内容请勾选「敏感」。</p>
      <div id="quick-text-edit-groups"></div>
      <div class="app-toolbar"><button id="quick-text-add-group" class="button" type="button">添加分组</button><button class="button primary" type="submit">保存配置</button><button id="quick-text-cancel" class="button" type="button">取消</button></div>
    </form>`);
  $('#device-input-text').closest('label').insertAdjacentHTML('afterend', '<label class="quick-text-sensitive"><input id="quick-text-sensitive" type="checkbox" />敏感内容</label>');

  const input = $('#device-input-text');
  const output = $('#text-input-output');
  const submit = $('#text-input-form button[type="submit"]');
  submit.insertAdjacentHTML('beforebegin', '<button class="button" type="button" id="favorite-add" disabled>保存为常用</button>');
  $('#text-input-form').insertAdjacentHTML('afterend', `
    <form id="favorite-form" class="hidden" autocomplete="off">
      <label for="favorite-name">常用名称</label>
      <input id="favorite-name" maxlength="80" required placeholder="例如：测试邮箱" />
      <button type="submit" class="button primary">保存到本机</button>
      <button type="button" class="button" id="favorite-cancel">取消</button>
      <small>内容以明文保存在本机。勾选「敏感内容」仅遮挡显示，请勿保存真实密码。</small>
    </form>`);
  const favorite = $('#favorite-form');
  const add = $('#favorite-add');
  const name = $('#favorite-name');
  function closeFavorite() {
    favorite.classList.add('hidden');
    favorite.reset();
  }
  add.onclick = () => {
    if (!input.value) {
      output.textContent = '请先输入要保存的文本。';
      input.focus();
      return;
    }
    favorite.classList.remove('hidden');
    name.focus();
  };
  $('#favorite-cancel').onclick = closeFavorite;
  favorite.onsubmit = async (event) => {
    event.preventDefault();
    const label = name.value.trim();
    if (!label || !input.value) {
      output.textContent = '请填写常用名称和输入内容。';
      return;
    }
    if (add.disabled) return;
    const next = groups.slice();
    const index = next.findIndex((group) => group.category === 'ADB' && group.title === '常用输入');
    const group = next[index] || { category: 'ADB', title: '常用输入', fields: [] };
    if (group.fields.some((field) => field.label === label || field.value === input.value)) {
      output.textContent = '名称或内容已存在，请在「管理快捷输入」中修改。';
      return;
    }
    if (group.fields.length >= 50 || (index < 0 && next.length >= 50)) {
      output.textContent = '已达到保存上限，请先整理快捷输入。';
      return;
    }
    const field = { label, value: input.value, sensitive: sensitiveInput };
    const updated = { ...group, fields: [...group.fields, field] };
    if (index < 0) next.unshift(updated);
    else next[index] = updated;
    const controls = [add, name, ...favorite.querySelectorAll('button'), $('#quick-text-edit'), $('#quick-text-reload')];
    controls.forEach((control) => { control.disabled = true; });
    try {
      await saveGroups(next);
      closeFavorite();
      $('#quick-text-status').textContent = '已保存到本机「常用输入」。';
    } catch (_) {
      $('#quick-text-status').textContent = '保存失败，请检查本地服务后重试。';
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  };
  async function saveGroups(next) {
    await api('/api/local/quick-text', { method: 'POST', headers, body: JSON.stringify({ groups: next }) });
    groups = next;
    render();
  }

  function setSensitive(value) {
    sensitiveInput = value;
    $('#quick-text-sensitive').checked = value;
    $('#device-input-text').type = value ? 'password' : 'text';
  }
  function render() {
    grid.innerHTML = groups.map((group, groupIndex) => `<article class="quick-text-group"><header><span>${escapeHtml(group.category)}</span><strong>${escapeHtml(group.title)}</strong></header><div>${group.fields.map((field, fieldIndex) => `<div class="quick-text-field${field.sensitive ? ' has-reveal' : ''}"><button class="quick-text-select" type="button" data-group="${groupIndex}" data-field="${fieldIndex}"><span>${escapeHtml(field.label)}</span><b>${field.sensitive ? '********' : escapeHtml(field.value)}</b></button>${field.sensitive ? `<button class="quick-text-reveal" type="button" data-reveal-group="${groupIndex}" data-reveal-field="${fieldIndex}" aria-label="显示${escapeHtml(field.label)}" aria-pressed="false"><i class="quick-text-eye" aria-hidden="true"></i></button>` : ''}</div>`).join('')}</div></article>`).join('') || '<p class="empty">暂无快捷输入，点击「管理快捷输入」添加。</p>';
    grid.querySelectorAll('[data-field]').forEach((button) => button.onclick = () => {
      closeFavorite();
      const group = groups[Number(button.dataset.group)];
      const field = group.fields[Number(button.dataset.field)];
      setSensitive(field.sensitive === true);
      $('#device-input-text').value = field.value;
      $('#text-input-output').textContent = `已选择：${group.title} · ${field.label}`;
      $('#device-input-text').focus();
    });
    grid.querySelectorAll('[data-reveal-field]').forEach((button) => button.onclick = () => {
      const field = groups[Number(button.dataset.revealGroup)].fields[Number(button.dataset.revealField)];
      const reveal = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(reveal));
      button.setAttribute('aria-label', `${reveal ? '隐藏' : '显示'}${field.label}`);
      button.classList.toggle('revealed', reveal);
      button.closest('.quick-text-field').querySelector('b').textContent = reveal ? field.value : '********';
    });
  }

  async function load() {
    closeFavorite();
    add.disabled = true;
    loaded = false;
    $('#quick-text-edit').disabled = true;
    $('#quick-text-reload').disabled = true;
    $('#quick-text-status').textContent = '正在读取本机配置…';
    try {
      const data = await api('/api/local/quick-text', { headers });
      if (!Array.isArray(data.groups)) throw new Error('本机配置格式无效');
      groups = data.groups;
      loaded = true;
      render();
      $('#quick-text-status').textContent = '本机配置 · 敏感字段默认隐藏';
    } catch (_) {
      $('#quick-text-status').textContent = '无法读取本机配置，请检查服务后点击「重新读取」。';
    } finally { add.disabled = !loaded; $('#quick-text-edit').disabled = !loaded; $('#quick-text-reload').disabled = false; }
  }

  function addField(holder, field = { label: '', value: '', sensitive: false }) {
    const row = document.createElement('div');
    row.className = 'quick-text-edit-field';
    row.innerHTML = '<label>名称<input data-key="label" maxlength="80" required /></label><label>内容<input data-key="value" maxlength="4096" autocomplete="off" /></label><label class="quick-text-sensitive"><input data-key="sensitive" type="checkbox" />敏感</label><button class="button" type="button">删除字段</button>';
    row.querySelector('[data-key="label"]').value = field.label;
    const value = row.querySelector('[data-key="value"]');
    value.value = field.value;
    value.type = field.sensitive ? 'password' : 'text';
    const sensitive = row.querySelector('[data-key="sensitive"]');
    sensitive.checked = field.sensitive;
    sensitive.onchange = () => { value.type = sensitive.checked ? 'password' : 'text'; };
    row.querySelector('button').onclick = () => row.remove();
    holder.append(row);
  }
  function addGroup(group = { category: '', title: '', fields: [] }) {
    const section = document.createElement('section');
    section.className = 'quick-text-edit-group';
    section.innerHTML = '<div class="quick-text-group-heading"><label>分类<input data-key="category" maxlength="80" /></label><label>分组名称<input data-key="title" maxlength="120" required /></label><button data-remove-group class="button" type="button">删除分组</button></div><div data-fields></div><button data-add-field class="button" type="button">添加字段</button>';
    section.querySelector('[data-key="category"]').value = group.category;
    section.querySelector('[data-key="title"]').value = group.title;
    const holder = section.querySelector('[data-fields]');
    for (const field of group.fields) addField(holder, field);
    section.querySelector('[data-add-field]').onclick = () => {
      if (holder.children.length >= 50) { $('#quick-text-status').textContent = '每组最多保存 50 个字段。'; return; }
      addField(holder);
    };
    section.querySelector('[data-remove-group]').onclick = () => section.remove();
    $('#quick-text-edit-groups').append(section);
  }
  function closeEditor() {
    add.disabled = !loaded;
    $('#quick-text-editor').classList.add('hidden');
    $('#quick-text-edit-groups').replaceChildren();
    $('#quick-text-edit').disabled = !loaded;
    $('#quick-text-reload').disabled = false;
  }
  $('#quick-text-edit').onclick = () => {
    closeFavorite();
    add.disabled = true;
    $('#quick-text-edit-groups').replaceChildren();
    for (const group of groups) addGroup(group);
    $('#quick-text-editor').classList.remove('hidden');
    $('#quick-text-edit').disabled = true;
    $('#quick-text-reload').disabled = true;
  };
  $('#quick-text-add-group').onclick = () => {
    if ($('#quick-text-edit-groups').children.length >= 50) { $('#quick-text-status').textContent = '最多保存 50 个分组。'; return; }
    addGroup();
  };
  $('#quick-text-cancel').onclick = closeEditor;
  $('#quick-text-reload').onclick = load;
  $('#quick-text-sensitive').onchange = () => setSensitive($('#quick-text-sensitive').checked);
  $('#quick-text-editor').onsubmit = async (event) => {
    event.preventDefault();
    const next = Array.from($('#quick-text-edit-groups').children, (section) => ({
      category: section.querySelector('[data-key="category"]').value,
      title: section.querySelector('[data-key="title"]').value,
      fields: Array.from(section.querySelector('[data-fields]').children, (row) => ({
        label: row.querySelector('[data-key="label"]').value,
        value: row.querySelector('[data-key="value"]').value,
        sensitive: row.querySelector('[data-key="sensitive"]').checked,
      })),
    }));
    const controls = Array.from($('#quick-text-editor').querySelectorAll('button, input'));
    controls.forEach((control) => { control.disabled = true; });
    try {
      await saveGroups(next);
      $('#device-input-text').value = '';
      setSensitive(false);
      closeEditor();
      $('#quick-text-status').textContent = '已保存到本机。';
    } catch (_) { $('#quick-text-status').textContent = '保存失败，修改仍在编辑器中，请检查服务后重试。'; }
    finally { controls.forEach((control) => { control.disabled = false; }); }
  };
  const canSend = () => selectedDevice()?.state === 'device' && !isIosDevice() && hasCapability('inputText');
  function resetInput() {
    closeFavorite();
    input.value = '';
    setSensitive(false);
    submit.disabled = !canSend();
    output.textContent = canSend() ? '请先在手机上点选目标输入框。' : '请选择支持 ADB 输入的 Android 设备。';
  }
  resetInput();

  $('#text-input-form').onsubmit = async (event) => {
    event.preventDefault();
    const text = input.value;
    const sensitive = sensitiveInput;
    if (!canSend() || !text || submit.disabled) return;
    if (text.includes('%s')) {
      output.textContent = 'ADB 会将 %s 转为空格，请改用剪贴板粘贴。';
      return;
    }
    const request = beginTargetRequest('input-text');
    submit.disabled = true;
    output.textContent = '正在发送…';
    try {
      const result = await api(`/api/devices/${encodeURIComponent(request.serial)}/input-text`, {
        method: 'POST', signal: request.signal, body: JSON.stringify({ text }),
      });
      if (!request.current()) return;
      if (result.requiresAdbKeyboard) {
        output.textContent = '请在手机上安装、启用并切换到 ADB Keyboard 后重试。';
      } else if (!result.success) {
        output.textContent = '发送失败，请检查手机连接和输入权限。';
      } else {
        output.textContent = sensitive ? '敏感内容已发送到当前焦点输入框。' : '已发送，请在手机上确认输入结果。';
        if (input.value === text) input.value = '';
      }
    } catch (_) {
      if (request.current()) output.textContent = '发送失败，请检查设备和本地服务。';
    } finally {
      if (request.current()) submit.disabled = !canSend();
    }
  };
  onTargetChange(() => {
    resetInput();
    render();
  });
  load();
})();
