const { setIcon, Scope, Notice } = require('obsidian');

function button(parent, text, run, icon, className = '') {
  const element = parent.createEl('button', { cls: `fe-base-config-add clickable-icon ${className}`, attr: { type: 'button' } });
  if (icon) setIcon(element, icon);
  if (text) element.appendText(text);
  element.addEventListener('click', run);
  return element;
}
function iconButton(parent, label, icon, run) {
  const element = button(parent, '', run, icon, 'fe-base-config-icon');
  element.setAttribute('aria-label', label); element.title = label;
  return element;
}
function select(parent, label, value, options, change) {
  const entries = (options || []).map(([id, text]) => [String(id), String(text)]);
  let current = String(value ?? '');
  const findLabel = val => entries.find(([id]) => id === String(val))?.[1] ?? entries[0]?.[1] ?? '';
  const element = parent.createEl('button', {
    cls: 'fe-base-config-select fe-base-select-trigger',
    attr: { type: 'button', 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
  });
  const textSpan = element.createSpan({ cls: 'fe-base-select-text', text: findLabel(current) });
  Object.defineProperty(element, 'value', {
    configurable: true,
    get() { return current; },
    set(next) {
      current = String(next ?? '');
      textSpan.textContent = findLabel(current);
    },
  });
  element.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    const existing = document.querySelector('.fe-base-action-menu.fe-base-select-menu');
    if (existing && existing.feBaseAnchor === element) {
      existing.feBaseClose?.();
      return;
    }
    element.setAttribute('aria-expanded', 'true');
    const { menu } = openActionMenu(element, entries.map(([id, text]) => ({
      title: text,
      checked: id === current,
      onClick: () => {
        current = id;
        textSpan.textContent = text;
        change(id);
      },
    })), {
      anchor: element,
      label,
      className: 'fe-base-select-menu',
      onClose: () => { if (element.isConnected) element.setAttribute('aria-expanded', 'false'); },
    });
    if (menu) menu.feBaseAnchor = element;
  });
  return element;
}
function segmented(parent, label, value, options, change) {
  const group = parent.createDiv({ cls: 'fe-base-segmented', attr: { role: 'group', 'aria-label': label } });
  const buttons = options.map(([id, text]) => {
    const active = String(id) === String(value ?? '');
    const btn = group.createEl('button', {
      cls: `fe-base-segmented-btn clickable-icon ${active ? 'is-active' : ''}`,
      text,
      attr: { type: 'button', 'aria-pressed': String(active) },
    });
    btn.addEventListener('click', () => {
      for (const item of buttons) {
        const isCurrent = item === btn;
        item.classList.toggle('is-active', isCurrent);
        item.setAttribute('aria-pressed', String(isCurrent));
      }
      if (String(id) !== String(value ?? '')) change(String(id));
    });
    return btn;
  });
  return group;
}
function input(parent, label, value, change, type = 'text') {
  const element = parent.createEl('input', { cls: 'fe-base-config-input', attr: { type, 'aria-label': label, placeholder: '请输入' } });
  element.value = value ?? '';
  if (type === 'number') element.step = 'any';
  element.addEventListener('change', () => change(element.value));
  return element;
}
function reorder(parent, row, items, index, change) {
  const handle = iconButton(row, '拖动调整顺序', 'grip-vertical', () => {});
  handle.draggable = true;
  handle.addEventListener('dragstart', event => {
    event.dataTransfer.setData('text/jdoc-config-index', String(index));
    event.dataTransfer.effectAllowed = 'move';
  });
  row.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('text/jdoc-config-index')) event.preventDefault();
  });
  row.addEventListener('drop', event => {
    event.preventDefault();
    const source = Number(event.dataTransfer.getData('text/jdoc-config-index'));
    if (!Number.isInteger(source) || source < 0 || source >= items.length || source === index) return;
    const [item] = items.splice(source, 1); items.splice(index, 0, item); change();
  });
  handle.addEventListener('keydown', event => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (next < 0 || next >= items.length) return;
    [items[index], items[next]] = [items[next], items[index]]; change();
  });
}
function openPanel(surface, anchor, title, renderContent, wide = false, options = {}) {
  const anchorIndex = [...(surface.toolbar?.children || [])].indexOf(anchor);
  const previous = surface.activeConfigPanel;
  const isSame = !!previous && previous.title === title && (previous.anchor === anchor || (anchorIndex >= 0 && previous.anchorIndex === anchorIndex));
  surface.closeConfigPanel?.();
  for (const existing of document.querySelectorAll('.fe-base-config-popover')) {
    if (existing.feBaseClose) existing.feBaseClose();
    else existing.remove();
  }
  if (isSame) return { panel: null, headerExtra: null, refresh() {}, close() {} };
  const size = options.size || (wide ? 'wide' : '');
  const classes = ['fe-base-config-popover', wide ? 'is-wide' : '', size ? `is-size-${size}` : '', options.className || ''].filter(Boolean).join(' ');
  const panel = document.body.createDiv({ cls: classes, attr: { role: 'dialog', 'aria-label': title } });
  let headerExtra = null;
  if (!options.hideTitle) {
    const header = panel.createDiv({ cls: options.subtleTitle ? 'fe-base-config-header is-subtle-header' : 'fe-base-config-header' });
    header.createDiv({ cls: `fe-base-config-title ${options.subtleTitle ? 'is-subtle' : ''}`, text: title });
    headerExtra = header.createDiv({ cls: 'fe-base-config-header-extra' });
  }
  const content = panel.createDiv({ cls: 'fe-base-config-content' });
  const scope = new Scope(surface.app.scope);
  scope.register(['Mod'], 's', () => {
    if (options.save) options.save();
    else { surface.saveViewConfig(); surface.save().catch(error => new Notice(error.message)); }
    return false;
  });
  surface.app.keymap.pushScope(scope);
  let closed = false;
  const currentAnchor = () => anchor.isConnected ? anchor : surface.toolbar?.children[anchorIndex] || anchor;
  const position = () => {
    const rect = currentAnchor().getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - box.height - 8))}px`;
  };
  const close = () => {
    if (closed) return;
    closed = true; panel.remove();
    options.onClose?.();
    surface.app.keymap.popScope(scope);
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('keydown', keydown, true);
    if (surface.closeConfigPanel === close) { surface.closeConfigPanel = null; surface.activeConfigPanel = null; }
  };
  const refresh = () => { if (!closed) { headerExtra?.empty(); content.empty(); renderContent(content, close, refresh, headerExtra); position(); } };
  const dismiss = event => { if (!panel.contains(event.target) && !currentAnchor().contains(event.target) && !event.target.closest('.modal-container,.menu,.fe-base-action-menu,.fe-base-field-default-list,.fe-base-date-popover')) close(); };
  const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); currentAnchor().isConnected && currentAnchor().focus(); } };
  surface.closeConfigPanel = close;
  surface.activeConfigPanel = { anchor, anchorIndex, title };
  panel.feBaseClose = close;
  refresh();
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('keydown', keydown, true);
  return { panel, headerExtra, refresh, close };
}

function closeActionMenus() {
  for (const existing of document.querySelectorAll('.fe-base-action-menu')) {
    if (existing.feBaseClose) existing.feBaseClose();
    else existing.remove();
  }
}

function openActionMenu(targetOrEvent, items, options = {}) {
  const anchorEl = options.anchor instanceof HTMLElement
    ? options.anchor
    : targetOrEvent instanceof HTMLElement
      ? targetOrEvent
      : targetOrEvent?.currentTarget instanceof HTMLElement
        ? targetOrEvent.currentTarget
        : targetOrEvent?.target instanceof HTMLElement
          ? targetOrEvent.target
          : null;
  const isSame = !!anchorEl && [...document.querySelectorAll('.fe-base-action-menu')]
    .some(existing => existing.feBaseAnchor === anchorEl);
  closeActionMenus();
  if (isSame) return { menu: null, close() {} };
  const menu = document.body.createDiv({
    cls: ['fe-base-action-menu', options.className || ''].filter(Boolean).join(' '),
    attr: { role: 'menu', 'aria-label': options.label || '操作菜单' },
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    menu.remove();
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('keydown', keydown, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', close);
    options.onClose?.();
  };
  const dismiss = event => {
    if (!menu.contains(event.target) && !(anchorEl && anchorEl.contains(event.target))) close();
  };
  const keydown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  const onScroll = event => {
    if (!menu.contains(event.target)) close();
  };
  for (const entry of items || []) {
    if (!entry) continue;
    if (entry.separator) {
      menu.createDiv({ cls: 'fe-base-action-menu-sep' });
      continue;
    }
    const item = menu.createEl('button', {
      cls: [
        'fe-base-action-menu-item',
        'clickable-icon',
        entry.danger ? 'is-danger' : '',
        entry.checked ? 'is-checked' : '',
      ].filter(Boolean).join(' '),
      attr: { type: 'button', role: 'menuitem' },
    });
    if (entry.icon) {
      const iconEl = item.createSpan({ cls: ['fe-base-action-menu-icon', entry.iconClass || ''].filter(Boolean).join(' ') });
      setIcon(iconEl, entry.icon);
    }
    item.createSpan({ cls: 'fe-base-action-menu-label', text: entry.title || '' });
    if (entry.checked) {
      const checkEl = item.createSpan({ cls: 'fe-base-action-menu-check' });
      setIcon(checkEl, 'check');
    }
    item.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      close();
      entry.onClick?.(event);
    });
  }
  const box = menu.getBoundingClientRect();
  const hasPointer = typeof targetOrEvent?.clientX === 'number' && (targetOrEvent.clientX || targetOrEvent.clientY);
  let left = 8;
  let top = 8;
  if (hasPointer) {
    left = targetOrEvent.clientX;
    top = targetOrEvent.clientY;
  } else if (anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    left = rect.left;
    top = rect.bottom + 4;
  }
  menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - box.height - 8))}px`;
  menu.feBaseAnchor = anchorEl;
  menu.feBaseClose = close;
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('keydown', keydown, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  return { menu, close };
}

module.exports = { button, iconButton, select, segmented, input, reorder, openPanel, openActionMenu, closeActionMenus };
