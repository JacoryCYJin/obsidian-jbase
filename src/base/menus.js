const { setIcon } = require('obsidian');
const { isPrimaryView, gridFields, primaryField, uid } = require('./model');
const { ConfirmModal, TextPrompt } = require('./modals');
const { openActionMenu } = require('./panel');
const { openFieldEditor } = require('./field-editor');

function moveSourceMenuItems(surface, itemId) {
  const groups = surface.base?.sourceGroups || [];
  if (!groups.length) return [];
  const currentGroup = surface.findSourceGroup?.(itemId) || null;
  const items = groups.map(group => ({
    title: `移至「${group.name}」`,
    icon: 'folder',
    checked: currentGroup?.id === group.id,
    onClick: () => surface.assignSourceToGroup(itemId, group.id),
  }));
  if (currentGroup) {
    items.push({
      title: '移出分类',
      icon: 'folder-minus',
      onClick: () => surface.assignSourceToGroup(itemId, null),
    });
  }
  return items;
}

function dashboardMenu(surface, dashboard, event) {
  const moveItems = moveSourceMenuItems(surface, dashboard.id);
  const items = [
    { title: '重命名', icon: 'pencil', onClick: () => new TextPrompt(surface.app, '重命名仪表盘', dashboard.name, name => surface.mutate(() => { dashboard.name = name; })).open() },
  ];
  if (moveItems.length) items.push({ separator: true }, ...moveItems);
  items.push(
    { separator: true },
    { title: '删除仪表盘', icon: 'trash-2', danger: true, onClick: () => new ConfirmModal(surface.app, '删除仪表盘', `确定删除仪表盘「${dashboard.name}」吗？`, () => surface.mutate(() => {
      surface.base.dashboards = (surface.base.dashboards || []).filter(item => item.id !== dashboard.id);
      for (const group of surface.base.sourceGroups || []) {
        group.itemIds = (group.itemIds || []).filter(id => id !== dashboard.id);
      }
      if (surface.base.activeDashboardId === dashboard.id) surface.base.activeDashboardId = null;
    })).open() },
  );
  openActionMenu(event, items, { label: '仪表盘操作' });
}

function sourceGroupMenu(surface, group, event) {
  const groups = surface.base?.sourceGroups || [];
  const index = groups.findIndex(item => item.id === group.id);
  const items = [
    { title: '重命名分类', icon: 'pencil', onClick: () => surface.renameSourceGroup(group) },
  ];
  if (index > 0) items.push({ title: '上移分类', icon: 'arrow-up', onClick: () => surface.moveSourceGroupBy(group.id, -1) });
  if (index >= 0 && index < groups.length - 1) items.push({ title: '下移分类', icon: 'arrow-down', onClick: () => surface.moveSourceGroupBy(group.id, 1) });
  items.push(
    { separator: true },
    { title: '删除分类', icon: 'trash-2', danger: true, onClick: () => surface.deleteSourceGroup(group) },
  );
  openActionMenu(event, items, { label: '分类操作' });
}

function tableMenu(surface, table, event) {
  const anchor = event.currentTarget;
  for (const previous of document.querySelectorAll('.fe-base-table-menu')) previous.feBaseClose ? previous.feBaseClose() : previous.remove();
  const menu = document.body.createDiv({ cls: 'fe-base-table-menu', attr: { role: 'menu', 'aria-label': `${table.name}操作` } });
  let closed = false;
  const close = () => {
    if (closed) return; closed = true; menu.remove();
    document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true);
  };
  menu.feBaseClose = close;
  const groups = surface.base?.sourceGroups || [];
  const entries = [
    ['重命名', 'pencil', () => surface.renameTable(table, anchor.closest('.fe-base-sidebar-item')), false, false],
    ['复制数据表', 'copy', () => surface.duplicateTable(table), false, false],
  ];
  if (groups.length) {
    entries.push(['移动到分类', 'folder', () => {
      const rect = anchor.getBoundingClientRect();
      const pointerEvent = { clientX: event.clientX || rect.right + 6, clientY: event.clientY || rect.top };
      openActionMenu(pointerEvent, moveSourceMenuItems(surface, table.id), { label: '移动到分类' });
    }, false, true]);
  }
  entries.push(['删除数据表', 'trash-2', () => surface.deleteTable(table), true, true]);
  for (const [label, icon, run, danger, sepBefore] of entries) {
    if (sepBefore) menu.createDiv({ cls: 'fe-base-table-menu-separator', attr: { role: 'separator' } });
    const item = menu.createEl('button', { cls: 'fe-base-table-menu-item clickable-icon', attr: { type: 'button', role: 'menuitem' } });
    if (danger) {
      item.classList.add('is-danger');
      item.disabled = !surface.base || surface.base.tables.length <= 1;
      item.setAttribute('aria-disabled', String(item.disabled));
      if (item.disabled) item.title = '至少保留一个数据表';
    }
    setIcon(item, icon); item.appendText(label); item.addEventListener('click', () => { close(); run(); });
  }
  const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
  const hasPointer = event.type === 'contextmenu' && (event.clientX || event.clientY);
  const rawLeft = hasPointer ? event.clientX : (rect.right + 6 + box.width + 8 <= window.innerWidth ? rect.right + 6 : rect.left - box.width - 6);
  const rawTop = hasPointer ? event.clientY : rect.top - 4;
  menu.style.left = `${Math.max(8, Math.min(rawLeft, window.innerWidth - box.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(rawTop, window.innerHeight - box.height - 8))}px`;
  const dismiss = ev => { if (!menu.contains(ev.target) && !anchor.contains(ev.target)) close(); };
  const keydown = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); anchor.focus(); } };
  document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
}

function fieldMenu(surface, field, event) {
  surface.beginViewEdit();
  const anchor = event.currentTarget?.closest?.('th,button') || event.target?.closest?.('th,button') || surface.root;
  const fields = gridFields(surface.doc, surface.view), index = fields.indexOf(field);
  const items = [
    { title: '编辑字段', icon: 'pencil', onClick: () => openFieldEditor(surface, anchor, field, value => surface.saveField(value, field.id)) },
    { title: '重命名字段', icon: 'type', onClick: () => new TextPrompt(surface.app, '重命名字段', field.name, name => surface.mutate(() => { field.name = name; })).open() },
    { title: '新增字段', icon: 'plus', onClick: () => openFieldEditor(surface, anchor, null, value => surface.addField(value)) },
    { separator: true },
  ];
  if (field.id !== primaryField(surface.doc).id) {
    items.push({ title: '隐藏字段', icon: 'eye-off', onClick: () => surface.mutateView(() => {
      surface.view.hiddenFields = [...new Set([...(surface.view.hiddenFields || []), field.id])];
    }) });
    if (index > 1) items.push({ title: '向左移动', icon: 'arrow-left', onClick: () => surface.moveColumn(field, -1) });
    if (index < fields.length - 1) items.push({ title: '向右移动', icon: 'arrow-right', onClick: () => surface.moveColumn(field, 1) });
  }
  items.push({ title: '冻结至此列', icon: 'pin', onClick: () => surface.mutateView(() => { surface.view.frozenFieldId = field.id; }) });
  if (surface.view.frozenFieldId) items.push({ title: '取消冻结', icon: 'pin-off', onClick: () => surface.mutateView(() => { delete surface.view.frozenFieldId; }) });
  for (const hidden of surface.doc.fields.filter(item => surface.view.hiddenFields?.includes(item.id))) {
    items.push({ title: '显示字段：' + hidden.name, icon: 'eye', onClick: () => surface.mutateView(() => {
      surface.view.hiddenFields = surface.view.hiddenFields.filter(id => id !== hidden.id);
    }) });
  }
  items.push(
    { separator: true },
    { title: '升序', icon: 'arrow-up', onClick: () => surface.mutateView(() => { surface.view.sort = null; surface.view.sorts = [{ field: field.id, direction: 'asc' }]; surface.view.autoSort = true; }) },
    { title: '降序', icon: 'arrow-down', onClick: () => surface.mutateView(() => { surface.view.sort = null; surface.view.sorts = [{ field: field.id, direction: 'desc' }]; surface.view.autoSort = true; }) },
    { title: '整列填色', icon: 'paint-bucket', onClick: () => surface.mutateView(() => {
      surface.view.colorRules = [...(surface.view.colorRules || []), { field: field.id, target: 'column', color: 'yellow' }];
    }) },
  );
  if (field.id !== primaryField(surface.doc).id) {
    items.push({ separator: true }, { title: '删除字段', icon: 'trash-2', danger: true, onClick: () => surface.deleteField(field) });
  }
  openActionMenu(event, items, { label: '字段菜单' });
}

function viewMenu(surface, view, event) {
  const items = [
    { title: '重命名', icon: 'pencil', onClick: () => surface.renameView(view) },
    { title: '复制视图', icon: 'copy', onClick: () => surface.mutate(() => {
      const copy = surface.stripGlobalFlags({ ...JSON.parse(JSON.stringify(surface.viewDrafts.get(surface.viewKey(view)) || view)), id: uid('view'), name: view.name + ' 副本' });
      surface.doc.views.splice(surface.doc.views.indexOf(view) + 1, 0, copy); surface.doc.activeViewId = copy.id;
    }) },
  ];
  if (surface.doc.views.length > 1 && !isPrimaryView(surface.doc, view)) {
    items.push({ separator: true }, { title: '删除视图', icon: 'trash-2', danger: true, onClick: () => new ConfirmModal(surface.app, '删除视图', `删除“${view.name}”的配置，保留数据表内记录。`, () => surface.mutate(() => {
      surface.doc.views = surface.doc.views.filter(item => item.id !== view.id); surface.viewDrafts.delete(surface.viewKey(view));
      if (surface.doc.activeViewId === view.id) surface.doc.activeViewId = surface.doc.views[0].id;
    })).open() });
  }
  openActionMenu(event, items, { label: '视图菜单' });
}

function addRecordMenu(surface, event) {
  const items = [{ title: '添加记录', icon: 'plus', onClick: () => surface.addRow() }];
  const row = surface.doc.rows.find(row => row.id === surface.activeRowId);
  if (row) items.push({ title: '添加子记录', icon: 'corner-down-right', onClick: () => surface.addSubRow(row) });
  openActionMenu(event, items, { label: '添加记录' });
}

function recordMenu(surface, row, event) {
  event.preventDefault();
  openActionMenu(event, [
    { title: '展开记录详情', icon: 'maximize-2', onClick: () => surface.openRecord(row) },
    { separator: true },
    { title: '在上方插入记录', icon: 'arrow-up-to-line', onClick: () => surface.insertRowRelative(row, 0) },
    { title: '在下方插入记录', icon: 'arrow-down-to-line', onClick: () => surface.insertRowRelative(row, 1) },
    { title: '添加子记录', icon: 'corner-down-right', onClick: () => surface.addSubRow(row) },
    { separator: true },
    { title: '复制记录', icon: 'copy', onClick: () => surface.duplicateRow(row) },
    { title: '删除记录', icon: 'trash-2', danger: true, onClick: () => surface.deleteRows(surface.selected.has(row.id) ? [...surface.selected] : [row.id]) },
  ], { label: '记录操作' });
}

function openCreateMenu(surface, event) {
  surface.closeConfigPanel?.();
  const anchor = event.currentTarget, menu = document.body.createDiv({ cls: 'fe-base-create-menu', attr: { role: 'dialog', 'aria-label': '新建与导入' } });
  for (const [section, label, icon, run] of [
    ['新建', '数据表', 'table-2', () => surface.createSource()],
    ['', '仪表盘', 'layout-dashboard', () => surface.createDashboard()],
    ['', '分类', 'folder-plus', () => surface.createSourceGroup()],
  ]) {
    if (section) menu.createDiv({ cls: 'fe-base-create-label', text: section });
    const item = menu.createEl('button', { cls: 'fe-base-create-item clickable-icon', attr: { type: 'button' } }); setIcon(item, icon); item.appendText(label);
    const arrow = item.createSpan({ cls: 'fe-base-create-arrow' }); setIcon(arrow, 'chevron-right');
    item.addEventListener('click', () => { close(); run(); });
  }
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true); };
  const dismiss = event => { if (!menu.contains(event.target) && !anchor.contains(event.target)) close(); };
  const keydown = event => { if (event.key === 'Escape') close(); };
  const position = () => {
    if (!menu.isConnected) return;
    const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; menu.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - box.height - 8))}px`;
  };
  position(); requestAnimationFrame(position); window.setTimeout(position, 50);
  document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
}

function openSearchPanel(surface, event) {
  if (surface.searchPanel?.isConnected) {
    surface.searchPanel.feBaseClose ? surface.searchPanel.feBaseClose() : surface.searchPanel.remove();
    return;
  }
  if (surface.searchPanel) surface.searchPanel.remove();
  const anchor = event.currentTarget;
  const panel = document.body.createDiv({ cls: 'fe-base-search-popover', attr: { role: 'dialog', 'aria-label': '搜索记录' } }); surface.searchPanel = panel;
  const box = panel.createDiv({ cls: 'fe-base-search-box' });
  const icon = box.createSpan({ cls: 'fe-base-search-icon' });
  setIcon(icon, 'search');
  const input = box.createEl('input', { attr: { type: 'search', placeholder: '在数据表中查找', 'aria-label': '搜索记录' } }); input.value = surface.view.search || '';
  let current = 0;
  const nav = box.createDiv({ cls: 'fe-base-search-nav' });
  const prevBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '上一个匹配项', title: '上一个匹配项' } }); setIcon(prevBtn, 'chevron-left');
  const counter = nav.createSpan({ cls: 'fe-base-search-counter' });
  const nextBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '下一个匹配项', title: '下一个匹配项' } }); setIcon(nextBtn, 'chevron-right');
  const go = direction => {
    const result = surface.visibleRecords;
    if (result?.doc !== surface.doc || result?.view !== surface.view) surface.renderBody();
    const rows = surface.visibleRecords.rows;
    if (!rows.length) { counter.textContent = '0/0'; return; }
    current = (current + direction + rows.length) % rows.length;
    const row = rows[current];
    const element = surface.grid?.revealRow(row.id, current);
    element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    surface.activateRow(row.id);
    counter.textContent = `${current + 1}/${rows.length}`;
  };
  const update = () => {
    surface.view.search = input.value;
    surface.visibleLimit = 100;
    surface.renderBody();
    const count = surface.visibleRecords.rows.length;
    current = 0;
    counter.textContent = `${count ? 1 : 0}/${count}`;
  };
  input.addEventListener('input', update);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); go(1); }
  });
  prevBtn.addEventListener('click', () => go(-1));
  nextBtn.addEventListener('click', () => go(1));
  const closeButton = panel.createEl('button', { cls: 'fe-base-icon-button clickable-icon fe-base-search-close', attr: { type: 'button', 'aria-label': '关闭搜索', title: '关闭搜索' } }); setIcon(closeButton, 'x');
  const close = () => { panel.remove(); if (surface.searchPanel === panel) surface.searchPanel = null; document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true); };
  panel.feBaseClose = close;
  closeButton.addEventListener('click', close);
  const dismiss = event => { if (!panel.contains(event.target) && !anchor.contains(event.target)) close(); };
  const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); anchor.focus(); } };
  const rect = anchor.getBoundingClientRect(), boxRect = panel.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(rect.right - boxRect.width, window.innerWidth - boxRect.width - 8))}px`; panel.style.top = `${rect.bottom + 6}px`;
  document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
  update(); input.focus();
}

function groupMenu(surface, key, event) {
  const prefix = JSON.parse(key), descendant = value => { const path = JSON.parse(value); return path.length > prefix.length && prefix.every((part, index) => path[index] === part); };
  openActionMenu(event, [
    { title: '展开该分组的子分组', icon: 'chevrons-down', onClick: () => { for (const value of surface.collapsed) if (descendant(value)) surface.collapsed.delete(value); surface.collapsed.delete(key); surface.renderAfterCollapse(); } },
    { title: '收起该分组的子分组', icon: 'chevrons-up', onClick: () => { for (const groupKey of surface.grid.groupKeys || []) if (descendant(groupKey)) surface.collapsed.add(groupKey); surface.renderAfterCollapse(); } },
    { title: '收起该分组', icon: 'chevron-up', onClick: () => { surface.collapsed.add(key); surface.renderAfterCollapse(); } },
  ], { label: '分组操作' });
}

module.exports = {
  dashboardMenu, sourceGroupMenu, tableMenu, fieldMenu, viewMenu, addRecordMenu,
  recordMenu, openCreateMenu, openSearchPanel, groupMenu,
};
