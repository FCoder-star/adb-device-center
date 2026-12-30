// Keep one real button per feature so search and device capability checks share its state.
(() => {
  const rail = $('#rail');
  const pane = $('#feature-pane');
  const star = 'M12 2.5l3 6.1 6.8 1-4.9 4.8 1.2 6.8-6.1-3.3-6.1 3.3 1.2-6.8-4.9-4.8 6.8-1z';
  const paths = {
    home:'M3 5q0-2 2-2h4v7H3zM15 3h4q2 0 2 2v5h-6zM3 14h6v7H5q-2 0-2-2zM15 14h6v5q0 2-2 2h-4z',
    debug:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3zM3 8h18M9 12l-2.5 2.5L9 17m6-5 2.5 2.5L15 17',
    data:'M4 6a8 3.5 0 1 0 16 0 8 3.5 0 1 0-16 0v12c0 4.6 16 4.6 16 0V6M4 12c0 4.6 16 4.6 16 0',
    controls:'M5 4h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V7q0-3 3-3zM12 18v3m-4 0h8M6 11h5M8.5 8.5v5M15 12h.3m2.4-2h.3',
    system:'M3 7q0-3 3-3h4l3 3h6q2 0 2 2v8q0 3-3 3H6q-3 0-3-3zM3 10h18',
    saved: star,
  };
  const icon = path => sidebarIcon(`<path d="${path}"/>`);
  const groups = [{id:'home',label:'工作台'}, ...sidebarGroups, {id:'saved',label:'我的收藏'}];
  const key = 'device-center.favorite-tools.v1';
  let saved = new Set();
  try { saved = new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch (_) {}
  let selected = 'home';
  const features = new Map();
  const category = id => pane.querySelector(`[data-sidebar-group="${id}"]`);
  pane.insertAdjacentHTML('beforeend', '<section class="sidebar-group" data-sidebar-group="saved"><nav class="app-debug-menu" id="saved-tools" aria-label="我的收藏"></nav><p>点击功能旁的星标，即可在这里快速打开。</p></section><div class="pane-art" aria-hidden="true"></div>');
  function show(id, expand = true) {
    if (selected !== id || expand) pane.scrollTop = 0;
    selected = id;
    for (const group of groups) {
      const active = group.id === id;
      category(group.id).hidden = !active;
      group.button.setAttribute('aria-pressed', String(active));
      if (active) pane.querySelector('strong').textContent = group.label;
    }
    if (expand) $('.app-shell').classList.remove('pane-folded');
  }
  for (const group of groups) {
    const button = document.createElement('button');
    button.id = 'rail-' + group.id;
    button.title = group.label;
    button.setAttribute('aria-label', group.label);
    button.innerHTML = icon(paths[group.id]);
    button.onclick = () => show(group.id);
    button.setAttribute('aria-controls', 'feature-pane');
    group.button = button;
    rail.append(button);
  }
  $('.sidebar').addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const inRail = rail.contains(event.target);
    const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
    const tools = '#feature-pane .feature-row > button:first-child';
    if (inRail && event.key === 'ArrowRight') {
      event.preventDefault();
      event.target.click();
      (visible(tools)[0] || $('#fold-pane')).focus();
    } else if (!inRail && event.key === 'ArrowLeft') {
      event.preventDefault();
      $('#rail-' + selected).focus();
    } else if (['ArrowDown','ArrowUp'].includes(event.key)) {
      const items = visible(inRail ? '#rail button' : tools);
      const index = items.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  });
  $('#fold-pane').innerHTML = icon('M3 4h18v16H3zM9 4v16m7-11-3 3 3 3');
  $('#fold-pane').onclick = () => {
    $('.app-shell').classList.add('pane-folded');
    $('#rail-' + selected).focus();
  };
  function pin(id, label) {
    const button = document.createElement('button');
    button.className = 'pin-tool';
    button.innerHTML = icon(star);
    button.title = (saved.has(id) ? '取消收藏' : '收藏') + label;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(saved.has(id)));
    button.onclick = () => {
      if (saved.has(id)) saved.delete(id);
      else saved.add(id);
      try { localStorage.setItem(key, JSON.stringify([...saved])); }
      catch (_) { notifyFilePush('收藏仅在当前窗口生效'); }
      refresh();
    };
    return button;
  }
  for (const button of pane.querySelectorAll('[data-side-app-tab], [data-local-tool], #show-device-home')) {
    const id = button.dataset.sideAppTab || button.dataset.localTool || 'home';
    button.dataset.feature = id;
    features.set(id, button);
    const row = document.createElement('div');
    row.className = 'feature-row';
    button.before(row);
    row.append(button, pin(id, button.textContent.trim()));
  }
  function refresh() {
    for (const group of groups) group.button.hidden = category(group.id).classList.contains('hidden');
    const list = $('#saved-tools');
    list.replaceChildren();
    for (const [id, button] of features) {
      const row = button.parentElement;
      row.hidden = button.classList.contains('hidden');
      const label = button.textContent.trim();
      const toggle = row.lastElementChild;
      const title = (saved.has(id) ? '取消收藏' : '收藏') + label;
      toggle.title = title;
      toggle.setAttribute('aria-label', title);
      toggle.setAttribute('aria-pressed', String(saved.has(id)));
      if (!saved.has(id) || row.hidden || button.closest('.sidebar-group.hidden')) continue;
      const copy = document.createElement('div');
      copy.className = 'feature-row';
      const link = document.createElement('button');
      link.innerHTML = button.innerHTML;
      link.classList.toggle('active', button.classList.contains('active'));
      link.onclick = () => button.click();
      copy.append(link, pin(id,label));
      list.append(copy);
    }
    show(category(selected).classList.contains('hidden') ? 'home' : selected, false);
  }
  window.addEventListener('workspace-capabilities', refresh);
  window.addEventListener('workspace-active', event => {
    const group = event.detail.closest('[data-sidebar-group]');
    if (group) selected = group.dataset.sidebarGroup;
    refresh();
  });
  refresh();
})();
