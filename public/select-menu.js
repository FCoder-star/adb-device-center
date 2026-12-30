// Keep the select as the source of truth for forms, type-ahead and change handlers.
// WKWebView paints its native popup outside the page, ignoring option colors.
(() => {
  const menu = document.createElement('div');
  menu.className = 'select-menu';
  menu.setAttribute('role', 'listbox');
  let owner;
  function close(restore = false) {
    if (!owner) return;
    const select = owner;
    owner = null;
    menu.remove();
    if (restore) select.focus({preventScroll:true});
  }
  function open(select) {
    close();
    owner = select;
    select.focus({preventScroll:true});
    menu.replaceChildren();
    menu.setAttribute('aria-label', select.getAttribute('aria-label') || select.title || '选择');
    let group;
    for (const option of select.options) {
      if (option.closest('[hidden]')) continue;
      if (option.parentElement !== group) {
        group = option.parentElement;
        if (group.tagName === 'OPTGROUP') {
          const label = document.createElement('div');
          label.textContent = group.label;
          menu.append(label);
        }
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.disabled = option.matches(':disabled');
      item.textContent = option.label;
      item.onclick = () => {
        close(true);
        if (select.matches(':disabled') || option.matches(':disabled') ||
            option.closest('select') !== select || option.selected) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event('input', {bubbles:true}));
        select.dispatchEvent(new Event('change', {bubbles:true}));
      };
      menu.append(item);
    }
    const current = menu.querySelector('[aria-selected=true]:enabled') || menu.querySelector(':enabled');
    if (!current) return close();
    const rect = select.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 14;
    const above = rect.top - 14;
    menu.style.minWidth = Math.min(rect.width, innerWidth - 16) + 'px';
    menu.style.maxHeight = Math.min(340, Math.max(above, below)) + 'px';
    (select.closest('dialog') || document.body).append(menu);
    menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (menu.offsetHeight > below && above > below
      ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + 'px';
    current.focus({preventScroll:true});
    current.scrollIntoView({block:'nearest'});
  }
  function eligible(el) {
    return el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && el.matches(':enabled');
  }
  document.addEventListener('mousedown', event => {
    if (menu.contains(event.target)) return;
    const previous = owner;
    close();
    if (event.button || !eligible(event.target)) return;
    event.preventDefault();
    if (event.target !== previous) open(event.target);
  }, true);
  document.addEventListener('keydown', event => {
    if (eligible(event.target) && ([' ', 'Enter', 'F4'].includes(event.key) ||
        (event.altKey && event.key === 'ArrowDown'))) {
      event.preventDefault();
      open(event.target);
    }
  }, true);
  menu.onkeydown = event => {
    const items = [...menu.querySelectorAll('button:enabled')];
    const index = items.indexOf(event.target);
    if (event.key === 'Tab') return close(true);
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return close(true);
    const next = {Home:0, End:items.length-1, ArrowDown:index+1, ArrowUp:index-1};
    items[(next[event.key] + items.length) % items.length].focus();
  };
  document.addEventListener('focusin', e => {
    if (owner && e.target !== owner && !menu.contains(e.target)) close();
  });
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());
  document.addEventListener('scroll', e => { if (e.target !== menu) close(); }, true);
})();
