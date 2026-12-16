const { setIcon } = require('obsidian');
const { cellFill } = require('./conditions');
const { openFieldEditor } = require('./field-editor');
const { openActionMenu } = require('./panel');
const { GridInteraction } = require('./interaction');
const { isSystemTimeField } = require('./modified-time');
const { groupRows, effectiveGroupsForView, effectiveRowHeightForView, globalColorRulesForView, parentIdFor, fieldById, primaryField, gridFields, columnWidth, removeFieldFromGroup, summaryOptionsFor, computeSummary, TYPE_ICONS, applyOptionTagStyle, isUniversalOption } = require('./model');

const ROW_HEIGHTS = { low: 36, medium: 52, high: 72, extra: 104 };
const GROUP_HEIGHT = 32;
const GROUP_SUMMARY_HEIGHT = 28;
const OVERSCAN_ROWS = 12;
const iconTemplates = new Map();
function appendCachedIcon(parent, icon) {
  let template = iconTemplates.get(icon);
  if (template === undefined) {
    const holder = document.createElement('span');
    setIcon(holder, icon);
    template = holder.firstElementChild || null;
    iconTemplates.set(icon, template);
  }
  if (template) parent.appendChild(template.cloneNode(true));
}
function iconButton(parent, label, icon, run, className = '') {
  const button = parent.createEl('button', { cls: `fe-base-icon-button clickable-icon ${className}`, attr: { type: 'button', 'aria-label': label, title: label } });
  appendCachedIcon(button, icon); button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); run(event); }); return button;
}
function createTree(rows, view) {
  const byId = new Map(rows.map(row => [row.id, row])), roots = [], children = new Map();
  for (const row of rows) {
    let parentId = parentIdFor(row, view);
    const seen = new Set([row.id]); let ancestor = parentId;
    while (ancestor && byId.has(ancestor) && !seen.has(ancestor)) { seen.add(ancestor); ancestor = parentIdFor(byId.get(ancestor), view); }
    if (!byId.has(parentId) || ancestor && seen.has(ancestor)) parentId = '';
    if (!parentId) { roots.push(row); continue; }
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(row);
  }
  return { roots, children };
}
function paintCell(cell, fill) {
  if (!fill) return;
  cell.classList.add('has-conditional-fill');
  cell.style.setProperty('--fe-base-fill', fill.color[2]);
  cell.style.setProperty('--fe-base-fill-dark', fill.color[3]);
  if (fill.bold) cell.style.fontWeight = '600';
}
function renderRecord(surface, row, fields, primary) {
  const { doc, view } = surface;
  const extraColorRules = globalColorRulesForView(doc, view, surface.primaryView);
  const tr = document.createElement('tr');
  tr.className = `${surface.selected.has(row.id) ? 'is-selected' : ''} ${surface.activeRowId === row.id ? 'is-active' : ''}`;
  tr.dataset.rowId = row.id;
  tr.addEventListener('click', () => surface.activateRow(row.id));
  tr.addEventListener('contextmenu', event => surface.recordMenu(row, event));
  const gutter = tr.createEl('td', { cls: 'fe-base-row-gutter' });
  paintCell(gutter, cellFill(row, null, doc, view, extraColorRules));
  const number = gutter.createSpan({ cls: 'fe-base-row-number' });
  const gutterActions = gutter.createDiv({ cls: 'fe-base-row-gutter-actions' });
  const grip = gutterActions.createSpan({ cls: 'fe-base-row-grip', attr: { title: '拖动调整行顺序', 'aria-label': '拖动调整行顺序' } });
  appendCachedIcon(grip, 'grip-vertical');
  grip.draggable = true;
  grip.addEventListener('click', event => event.stopPropagation());
  grip.addEventListener('dragstart', event => {
    surface.draggingRowId = row.id;
    event.dataTransfer.setData('text/jbase-row', row.id);
    event.dataTransfer.effectAllowed = 'move';
    tr.classList.add('is-row-dragging');
  });
  grip.addEventListener('dragend', () => {
    surface.draggingRowId = null;
    tr.classList.remove('is-row-dragging');
    for (const el of surface.grid?.table.querySelectorAll('.is-row-drop-before, .is-row-drop-after') || []) {
      el.classList.remove('is-row-drop-before', 'is-row-drop-after');
    }
  });
  tr.addEventListener('dragover', event => {
    if (!surface.draggingRowId && !event.dataTransfer.types.includes('text/jbase-row')) return;
    if (surface.draggingRowId === row.id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = tr.getBoundingClientRect();
    const pos = event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
    tr.classList.toggle('is-row-drop-before', pos === 'before');
    tr.classList.toggle('is-row-drop-after', pos === 'after');
  });
  tr.addEventListener('dragleave', event => {
    if (!tr.contains(event.relatedTarget)) {
      tr.classList.remove('is-row-drop-before', 'is-row-drop-after');
    }
  });
  tr.addEventListener('drop', event => {
    const sourceId = surface.draggingRowId || event.dataTransfer.getData('text/jbase-row');
    const pos = tr.classList.contains('is-row-drop-before') ? 'before' : 'after';
    tr.classList.remove('is-row-drop-before', 'is-row-drop-after');
    if (!sourceId || sourceId === row.id) return;
    event.preventDefault();
    surface.reorderRow(sourceId, row.id, pos);
  });
  const checkbox = gutterActions.createEl('input', { attr: { type: 'checkbox', 'aria-label': `选择记录 ${row.values[primary.id] || row.id}` } }); checkbox.checked = surface.selected.has(row.id);
  checkbox.addEventListener('click', event => event.stopPropagation());
  checkbox.addEventListener('change', () => {
    checkbox.checked ? surface.selected.add(row.id) : surface.selected.delete(row.id);
    if (!checkbox.checked && surface.activeRowId === row.id) surface.activeRowId = null;
    surface.syncRowSelection([row.id]);
  });
  let title, outlineArea;
  const cells = [];
  for (const field of fields) {
    const td = tr.createEl('td'); td.dataset.fieldId = field.id; td.dataset.rowId = row.id; td.setAttribute('role', 'gridcell'); td.style.width = `${columnWidth(view, field)}px`; td.style.minWidth = td.style.width; td.classList.toggle('fe-base-checkbox-column', field.type === 'checkbox');
    if (isSystemTimeField(field)) td.setAttribute('aria-readonly', 'true');
    paintCell(td, cellFill(row, field, doc, view, extraColorRules));
    if (field === primary) {
      td.classList.add('fe-base-title-cell');
      outlineArea = td.createDiv({ cls: 'fe-base-record-outline' });
      outlineArea.addEventListener('pointerdown', event => event.stopPropagation());
      outlineArea.addEventListener('click', event => event.stopPropagation());
      title = td.createDiv({ cls: 'fe-base-record-title' });
      title.appendChild(surface.cellEditor(row, field));
      const recordActions = title.createSpan({ cls: 'fe-base-record-actions' });
      iconButton(recordActions, '添加子项目', 'plus', () => surface.addSubRow(row));
    } else td.appendChild(surface.cellEditor(row, field));
    cells.push(td);
  }
  return { element: tr, number, title, outlineArea, checkbox, cells, rowId: row.id };
}

function updateRecordOutline(surface, entry, record) {
  const { row, depth, number, childCount } = record;
  if (!entry.outline || entry.outline.number !== number) entry.number.textContent = number == null ? '' : String(number);
  entry.title.parentElement.style.setProperty('--fe-base-outline-width', `${depth * 24}px`);
  entry.element.classList.toggle('has-inset-separator', record.separatorInset > 0);
  entry.title.parentElement.style.setProperty('--fe-base-separator-inset', `${record.separatorInset || 0}px`);
  entry.title.classList.toggle('has-child-records', childCount > 0);
  entry.outlineArea.classList.toggle('is-child-record', depth > 0);
  const kind = childCount ? 'parent' : depth ? 'child' : 'root';
  if (entry.outline?.kind !== kind) {
    entry.marker?.remove();
    entry.childCount?.remove();
    entry.marker = null;
    entry.childCount = null;
    if (kind === 'parent') {
      const key = surface.rowCollapseKey(row.id);
      const toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'fe-base-record-toggle';
      toggle.addEventListener('pointerdown', event => event.stopPropagation());
      toggle.addEventListener('dblclick', event => event.stopPropagation());
      toggle.addEventListener('click', event => {
        event.stopPropagation();
        surface.collapsedRows.has(key) ? surface.collapsedRows.delete(key) : surface.collapsedRows.add(key);
        surface.renderAfterCollapse();
      });
      entry.marker = toggle;
      entry.childCount = document.createElement('span');
      entry.childCount.className = 'fe-base-child-count';
      appendCachedIcon(entry.childCount, 'git-fork');
      entry.childCountValue = document.createElement('span');
      entry.childCount.appendChild(entry.childCountValue);
      entry.title.querySelector('.fe-base-record-actions').appendChild(entry.childCount);
      entry.title.prepend(entry.marker);
    }
  }
  const collapsed = surface.collapsedRows.has(surface.rowCollapseKey(row.id));
  if (entry.marker && (entry.outline?.kind !== kind || entry.outline?.collapsed !== collapsed)) {
    entry.marker.setAttribute('aria-label', collapsed ? '展开子项目' : '收起子项目');
    entry.marker.setAttribute('aria-expanded', String(!collapsed));
    setIcon(entry.marker, collapsed ? 'chevron-right' : 'chevron-down');
  }
  if (entry.childCount && entry.outline?.childCount !== childCount) {
    entry.childCountValue.textContent = String(childCount);
    entry.childCount.setAttribute('aria-label', `${childCount} 个子项目`);
  }
  const guideLevels = [...(record.guideLevels || [])];
  if (childCount && !collapsed) guideLevels.push(depth);
  const guideKey = `${guideLevels.join(',')}:${record.endsGuide}`;
  if (!entry.outline || entry.outline.guideKey !== guideKey) {
    for (const guide of entry.title.parentElement.querySelectorAll('.fe-base-tree-guide')) guide.remove();
    for (const level of guideLevels) {
      const host = level === depth ? entry.title : entry.outlineArea;
      const guide = host.createSpan({ cls: 'fe-base-tree-guide', attr: { 'aria-hidden': 'true' } });
      guide.style.left = level === depth ? '12px' : `${level * 24 + 12}px`;
      if (level === depth) guide.classList.add('starts-at-toggle');
      if (level === depth - 1 && record.endsGuide) guide.classList.add('ends-at-node');
    }
  }
  entry.outline = { depth, number, kind, childCount, collapsed, guideKey };
}

function placeNodes(parent, nodes, cursor = parent.firstElementChild) {
  for (const node of nodes) {
    if (cursor !== node) parent.insertBefore(node, cursor);
    cursor = node.nextElementSibling;
  }
}

function createColumnGuide(host, table, edge = 'right') {
  const win = host.ownerDocument.defaultView;
  const line = host.createDiv({ cls: 'fe-base-column-resize-guide', attr: { 'aria-hidden': 'true' } });
  if (edge === 'left') line.classList.add('fe-base-column-drop-guide');
  let active = null, dragging = false;
  line.hidden = true;
  const update = () => {
    if (!active) { line.hidden = true; return; }
    const bounds = host.getBoundingClientRect(), header = active.getBoundingClientRect(), grid = table.getBoundingClientRect();
    // Rects use viewport coordinates; the overlay belongs to this scroll container.
    const scaleX = host.offsetWidth ? bounds.width / host.offsetWidth : 1;
    const scaleY = host.offsetHeight ? bounds.height / host.offsetHeight : 1;
    if (!scaleX || !scaleY) { line.hidden = true; return; }
    const left = bounds.left + host.clientLeft * scaleX;
    const top = Math.max(bounds.top + host.clientTop * scaleY, header.top);
    const right = left + host.clientWidth * scaleX;
    const bottom = Math.min(bounds.top + (host.clientTop + host.clientHeight) * scaleY, grid.bottom);
    const boundary = header[edge];
    line.hidden = boundary < left || boundary > right || bottom <= top;
    line.style.left = `${(boundary - bounds.left) / scaleX + host.scrollLeft - host.clientLeft - 1}px`;
    line.style.top = `${(top - bounds.top) / scaleY + host.scrollTop - host.clientTop}px`;
    line.style.height = `${Math.max(0, (bottom - top) / scaleY)}px`;
  };
  win.addEventListener('scroll', update, true);
  win.addEventListener('resize', update);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  observer?.observe(host);
  return {
    show(th) { if (!dragging) active = th; update(); },
    hide(th) { if (!dragging && (!th || active === th)) { active = null; update(); } },
    start(th) { active = th; dragging = true; update(); },
    update,
    finish(th, handle) { dragging = false; active = handle.matches(':hover') ? th : null; update(); },
    destroy() { win.removeEventListener('scroll', update, true); win.removeEventListener('resize', update); observer?.disconnect(); line.remove(); },
  };
}

function installColumnResize(surface, table, th, field, guide) {
  const handle = th.createDiv({ cls: 'fe-base-column-resizer', attr: { role: 'separator', 'aria-label': `调整${field.name}列宽`, 'aria-orientation': 'vertical', tabindex: '0' } });
  handle.addEventListener('pointerenter', () => guide.show(th));
  handle.addEventListener('pointerleave', () => guide.hide(th));
  handle.addEventListener('focus', () => guide.show(th));
  handle.addEventListener('blur', () => guide.hide(th));
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const startX = event.clientX, original = columnWidth(surface.view, field), index = gridFields(surface.doc, surface.view).indexOf(field) + 2;
    const cells = [...table.querySelectorAll('[data-field-id]')].filter(cell => cell.dataset.fieldId === field.id), column = table.querySelectorAll('colgroup col')[gridFields(surface.doc, surface.view).indexOf(field) + 1];
    let width = original;
    const paint = value => {
      for (const cell of cells) { cell.style.width = `${value}px`; cell.style.minWidth = `${value}px`; }
      if (column) column.style.width = `${value}px`;
      table.style.width = `${[...table.querySelectorAll('colgroup col')].reduce((sum, col) => sum + (parseFloat(col.style.width) || 0), 0)}px`;
      guide.update();
    };
    handle.setPointerCapture(event.pointerId); handle.classList.add('is-resizing');
    guide.start(th);
    const move = event => { width = Math.max(72, Math.round(original + event.clientX - startX)); paint(width); };
    const finish = event => {
      handle.classList.remove('is-resizing'); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', cancel);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      guide.finish(th, handle);
      if (width !== original) surface.mutateView(() => { surface.view.columnWidths = { ...surface.view.columnWidths, [field.id]: width }; });
    };
    const cancel = () => { width = original; paint(original); finish({ pointerId: event.pointerId }); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', cancel);
  });
  handle.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); surface.mutateView(() => { surface.view.columnWidths = { ...surface.view.columnWidths, [field.id]: Math.max(72, columnWidth(surface.view, field) + (event.key === 'ArrowLeft' ? -8 : 8)) }; });
  });
}
function renderGrid(surface, host, allRows) {
  const { doc, view } = surface;
  const grouping = effectiveGroupsForView(doc, view, surface.primaryView), fields = gridFields(doc, view), primary = primaryField(doc);
  const wrapper = host.createDiv({ cls: 'fe-base-grid-wrap' });
  const rowHeightMode = effectiveRowHeightForView(doc, view, surface.primaryView);
  const rowHeightPx = ROW_HEIGHTS[rowHeightMode] || ROW_HEIGHTS.low;
  const table = wrapper.createEl('table', { cls: 'fe-base-grid' }); table.dataset.rowHeight = rowHeightMode;
  const resizeGuide = createColumnGuide(host, table);
  const dropGuide = createColumnGuide(host, table, 'left');
  let draggingFieldId = null;
  const clearColumnDrop = () => {
    draggingFieldId = null;
    dropGuide.hide();
    for (const cell of table.querySelectorAll('.is-drag-over')) cell.classList.remove('is-drag-over');
  };
  const caption = table.createEl('caption', { cls: 'fe-base-sr-only', text: doc.name }); caption.id = `fe-base-grid-caption-${doc.id}`;
  table.setAttribute('aria-labelledby', caption.id);
  const colgroup = table.createEl('colgroup');
  const gutterColumn = colgroup.createEl('col'); gutterColumn.style.width = '64px';
  for (const field of fields) { const column = colgroup.createEl('col'); column.style.width = `${columnWidth(view, field)}px`; }
  table.style.width = `${64 + fields.reduce((sum, field) => sum + columnWidth(view, field), 0)}px`;
  const head = table.createEl('thead').createEl('tr');
  head.createEl('th', { cls: 'fe-base-row-gutter', text: '#' });
  for (const field of fields) {
    const th = head.createEl('th'); th.dataset.fieldId = field.id; th.style.width = `${columnWidth(view, field)}px`; th.style.minWidth = th.style.width; th.classList.toggle('fe-base-checkbox-column', field.type === 'checkbox');
    const button = th.createEl('button', { cls: 'fe-base-field-button clickable-icon', attr: { type: 'button', title: `${field.name}：单击选中整列，双击设置字段` } });
    setIcon(button, TYPE_ICONS[field.type] || 'type'); button.createSpan({ text: field.name });
    button.addEventListener('click', () => surface.grid?.selectColumn(field.id));
    button.addEventListener('dblclick', event => {
      event.preventDefault();
      openFieldEditor(surface, button, field, value => surface.saveField(value, field.id));
    });
    button.addEventListener('contextmenu', event => { event.preventDefault(); surface.fieldMenu(field, event); });
    button.draggable = field.id !== primaryField(doc).id;
    button.addEventListener('dragstart', event => {
      clearColumnDrop();
      draggingFieldId = field.id;
      resizeGuide.hide();
      event.dataTransfer.setData('text/jdoc-base-field', field.id);
      event.dataTransfer.effectAllowed = 'move';
    });
    button.addEventListener('dragend', clearColumnDrop);
    th.addEventListener('dragover', event => {
      if (field.id !== primaryField(doc).id && field.id !== draggingFieldId && event.dataTransfer.types.includes('text/jdoc-base-field')) {
        event.preventDefault();
        for (const cell of table.querySelectorAll('.is-drag-over')) if (cell !== th) cell.classList.remove('is-drag-over');
        th.classList.add('is-drag-over');
        dropGuide.show(th);
      } else {
        dropGuide.hide();
      }
    });
    th.addEventListener('dragleave', event => {
      if (event.relatedTarget && th.contains(event.relatedTarget)) return;
      th.classList.remove('is-drag-over');
      dropGuide.hide(th);
    });
    th.addEventListener('drop', event => {
      clearColumnDrop();
      const source = fieldById(doc, event.dataTransfer.getData('text/jdoc-base-field'));
      if (!source || source === field || source.id === primaryField(doc).id || field.id === primaryField(doc).id) return;
      event.preventDefault();
      const group = doc.fieldGroups?.find(group => group.fields.includes(source.id));
      if (group && !group.fields.includes(field.id)) surface.mutate(() => removeFieldFromGroup(doc, source.id), false);
      surface.mutateView(() => {
        const order = gridFields(doc, view).filter(item => item !== source);
        order.splice(order.indexOf(field), 0, source);
        surface.view.fieldOrder = order.map(item => item.id);
      });
    });
    installColumnResize(surface, table, th, field, resizeGuide);
  }
  if (doc.fieldGroups?.length) {
    const groups = table.querySelector('thead').insertRow(0); groups.className = 'fe-base-field-group-head';
    groups.createEl('th');
    const visible = fields;
    for (let index = 0; index < visible.length;) {
      const group = doc.fieldGroups.find(group => group.fields.includes(visible[index].id));
      let count = 1;
      while (group && index + count < visible.length && group.fields.includes(visible[index + count].id)) count++;
      groups.createEl('th', { text: group?.name || '', attr: { colspan: count, title: group?.description || '' } });
      index += count;
    }
    table.classList.add('has-field-groups');
  }
  const frozenOffsets = new Map();
  const frozen = fields.findIndex(field => field.id === view.frozenFieldId);
  let left = 64;
  for (const field of fields.slice(0, frozen + 1)) {
    frozenOffsets.set(field.id, left);
    left += columnWidth(view, field);
  }
  const setFrozen = cells => {
    for (const cell of cells) {
      const offset = frozenOffsets.get(cell.dataset.fieldId);
      if (offset === undefined) continue;
      cell.classList.add('is-frozen-column');
      cell.style.left = offset + 'px';
    }
  };
  if (frozenOffsets.size) setFrozen(head.cells);

  const collectSections = () => {
    const { roots, children } = createTree(allRows, view), sections = [];
    const subtreeSizes = new Map();
    const subtreeSize = row => {
      if (!subtreeSizes.has(row.id)) {
        subtreeSizes.set(row.id, (children.get(row.id) || []).reduce((size, child) => size + subtreeSize(child), 1));
      }
      return subtreeSizes.get(row.id);
    };
    const collectRow = (records, row, depth, number) => {
      const childRows = children.get(row.id) || [];
      records.push({ row, depth, number, childCount: childRows.length });
      if (!surface.collapsedRows.has(surface.rowCollapseKey(row.id))) {
        for (const child of childRows) collectRow(records, child, depth + 1, null);
      }
    };
    const collectGroups = (records, level = 0, path = [], values = {}) => {
      if (level >= grouping.length) {
        const section = { id: 'rows:' + JSON.stringify(path), records: [] };
        records.forEach((row, index) => collectRow(section.records, row, 0, index + 1));
        sections.push(section);
        return;
      }
      const condition = grouping[level], field = fieldById(doc, condition.field);
      if (!field) { collectGroups(records, level + 1, path, values); return; }
      const groups = groupRows(doc, records, field.id);
      if (!['singleSelect', 'multiSelect'].includes(field.type)) groups.sort((a, b) => field.type === 'number' ? Number(a.id) - Number(b.id) : a.label.localeCompare(b.label, 'zh-CN', { numeric: true }));
      if (condition.direction === 'desc') groups.reverse();
      for (const group of groups) {
        const groupPath = [...path, group.id], key = JSON.stringify([doc.id, view.id, ...groupPath]);
        const collapsed = surface.collapsed.has(key);
        const inherited = { ...values, [field.id]: field.type === 'multiSelect' ? (group.id ? [group.id] : []) : field.type === 'number' && group.id !== '' ? Number(group.id) : field.type === 'checkbox' ? group.id === 'true' : group.id };
        const total = group.rows.reduce((size, row) => size + subtreeSize(row), 0);
        sections.push({ id: 'group:' + key, group, key, level, collapsed, inherited, field, total });
        if (!collapsed) collectGroups(group.rows, level + 1, groupPath, inherited);
      }
    };
    collectGroups(roots);
    return sections;
  };
  const createGroupRow = section => {
    const { group, key, level, collapsed, field, total } = section;
    const groupRow = document.createElement('tr');
    groupRow.className = 'fe-base-group-row';
    groupRow.dataset.groupKey = key;
    const cell = groupRow.createEl('td', { attr: { colspan: fields.length + 1 } });
    const header = cell.createDiv({ cls: 'fe-base-group-header' });
    header.style.paddingLeft = (8 + level * 22) + 'px';
    const toggle = header.createEl('button', { cls: 'fe-base-group-toggle clickable-icon', attr: { type: 'button', 'aria-label': collapsed ? '展开分组' : '收起分组' } });
    setIcon(toggle, collapsed ? 'chevron-right' : 'chevron-down');
    if (group.option) applyOptionTagStyle(toggle.createSpan({ cls: 'fe-base-tag', text: group.label }), group.option.color, { isUniversal: isUniversalOption(field, group.option) });
    else toggle.createSpan({ text: group.label });
    toggle.createSpan({ cls: 'fe-base-group-count', text: `${total} 条` });
    toggle.addEventListener('click', () => { collapsed ? surface.collapsed.delete(key) : surface.collapsed.add(key); surface.renderAfterCollapse(); });
    const menu = header.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '分组更多操作' } });
    menu.addEventListener('click', event => surface.groupMenu(key, event));
    return { element: groupRow };
  };
  const forgetRow = entry => {
    if (entry.rowId) {
      for (const tag of entry.element.querySelectorAll('.fe-base-multi-value')) surface.tagResizeObserver.unobserve(tag);
    }
    entry.element.remove();
  };
  const createRecord = item => {
    const entry = renderRecord(surface, item.row, fields, primary);
    entry.recordIndex = item.recordIndex;
    entry.element.dataset.recordIndex = String(item.recordIndex);
    if (frozenOffsets.size) setFrozen(entry.element.cells);
    updateRecordOutline(surface, entry, item);
    return entry;
  };
  const activeSummaries = Object.entries(view.summaries || {}).filter(([, type]) => type && type !== 'none');
  const hasSummaries = activeSummaries.length > 0;
  const openSummaryMenu = (field, event) => {
    const current = view.summaries?.[field.id] || 'none';
    openActionMenu(event, summaryOptionsFor(field).map(([id, label]) => ({
      title: label,
      checked: current === id,
      onClick: () => {
        surface.mutateView(() => {
          const next = { ...(surface.view.summaries || {}) };
          if (id === 'none') delete next[field.id];
          else next[field.id] = id;
          surface.view.summaries = next;
        });
      },
    })), { label: '汇总统计' });
  };
  const buildGroupSummaryRow = rows => {
    const tr = document.createElement('tr');
    tr.className = 'fe-base-group-summary-row';
    const gutter = tr.createEl('td', { cls: 'fe-base-row-gutter', text: '' });
    gutter.setAttribute('aria-hidden', 'true');
    for (const field of fields) {
      const td = tr.createEl('td');
      td.dataset.fieldId = field.id;
      td.style.width = `${columnWidth(view, field)}px`;
      td.style.minWidth = td.style.width;
      const type = view.summaries?.[field.id];
      const text = type ? computeSummary(field, rows, type) : '';
      if (text) td.createSpan({ cls: 'fe-base-group-summary-value', text });
    }
    if (frozenOffsets.size) setFrozen(tr.cells);
    return tr;
  };

  // Build unified virtual item list while keeping complete logical dataRows for selection & copy/paste
  const items = [];
  const dataRows = [];
  const recordIndexById = new Map();
  const groupKeys = [];
  const flat = !grouping.length && !allRows.some(row => parentIdFor(row, view));
  if (flat) {
    for (let index = 0; index < allRows.length; index++) {
      const row = allRows[index];
      const item = { kind: 'record', key: 'r:' + row.id, estHeight: rowHeightPx, recordIndex: index, itemIndex: index, row, depth: 0, number: index + 1, childCount: 0 };
      items.push(item);
      dataRows.push(item);
      if (!recordIndexById.has(row.id)) recordIndexById.set(row.id, index);
    }
  } else {
    const sections = collectSections();
    for (const section of sections) {
      if (section.group) {
        groupKeys.push(section.key);
        items.push({ kind: 'group', key: 'g:' + section.key, estHeight: GROUP_HEIGHT, section });
        continue;
      }
      for (const record of section.records) {
        const recordIndex = dataRows.length;
        const itemIndex = items.length;
        const item = { kind: 'record', key: 'r:' + record.row.id, estHeight: rowHeightPx, recordIndex, itemIndex, ...record };
        items.push(item);
        dataRows.push(item);
        if (!recordIndexById.has(record.row.id)) recordIndexById.set(record.row.id, recordIndex);
      }
      if (hasSummaries && section.records.length) {
        items.push({ kind: 'group-summary', key: 's:' + section.id, estHeight: GROUP_SUMMARY_HEIGHT, rows: section.records.map(r => r.row) });
      }
    }
  }

  const itemCount = items.length;
  let nextAtDepth = [];
  for (let index = itemCount - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind !== 'record') { nextAtDepth = []; continue; }
    item.hasFollowingSibling = !!nextAtDepth[item.depth];
    nextAtDepth[item.depth] = item;
    nextAtDepth.length = item.depth + 1;
  }
  let ancestors = [];
  for (let index = 0; index < itemCount; index++) {
    const item = items[index], next = items[index + 1];
    if (item.kind !== 'record') { ancestors = []; continue; }
    item.separatorInset = next?.kind === 'record'
      ? Math.min(item.depth + 1, next.depth) * 24 : 0;
    item.guideLevels = [];
    for (let level = 0; level < item.depth; level++) {
      if (level === item.depth - 1 || ancestors[level + 1]?.hasFollowingSibling) item.guideLevels.push(level);
    }
    item.endsGuide = item.depth > 0 && !item.hasFollowingSibling;
    ancestors[item.depth] = item;
    ancestors.length = item.depth + 1;
  }
  const heights = new Float64Array(itemCount);
  const offsets = new Float64Array(itemCount + 1);
  for (let i = 0; i < itemCount; i++) heights[i] = items[i].estHeight;
  const rebuildOffsets = (from = 0) => {
    for (let i = from; i < itemCount; i++) offsets[i + 1] = offsets[i] + heights[i];
  };
  rebuildOffsets(0);
  const indexAtOffset = y => {
    if (!itemCount) return 0;
    if (y <= 0) return 0;
    if (y >= offsets[itemCount]) return itemCount - 1;
    let lo = 0, hi = itemCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= y) lo = mid + 1;
      else if (offsets[mid] > y) hi = mid - 1;
      else return mid;
    }
    return Math.min(itemCount - 1, Math.max(0, lo));
  };

  const tbody = table.createEl('tbody');
  const createSpacer = () => {
    const tr = document.createElement('tr');
    tr.className = 'fe-base-virtual-spacer';
    tr.setAttribute('aria-hidden', 'true');
    const td = tr.createEl('td', { attr: { colspan: fields.length + 1 } });
    tr.hidden = true;
    return { tr, td };
  };
  const topSpacer = createSpacer();
  const bottomSpacer = createSpacer();
  tbody.append(topSpacer.tr, bottomSpacer.tr);

  const setSpacerHeight = (spacer, px) => {
    const value = Math.max(0, Math.round(px));
    spacer.tr.hidden = value <= 0;
    spacer.td.style.height = value > 0 ? `${value}px` : '0px';
  };

  const tfoot = table.createEl('tfoot');
  const summaryRow = tfoot.createEl('tr', { cls: 'fe-base-summary-row' });
  summaryRow.createEl('td', { cls: 'fe-base-row-gutter fe-base-summary-label', text: '汇总' });
  for (const field of fields) {
    const td = summaryRow.createEl('td');
    td.dataset.fieldId = field.id;
    td.style.width = `${columnWidth(view, field)}px`;
    td.style.minWidth = td.style.width;
    const type = view.summaries?.[field.id] || 'none';
    const text = computeSummary(field, allRows, type);
    const btn = td.createEl('button', {
      cls: `fe-base-summary-button clickable-icon ${text ? 'has-value' : ''}`,
      attr: { type: 'button', 'aria-label': `${field.name}汇总` },
      text: text || '统计',
    });
    btn.addEventListener('click', event => openSummaryMenu(field, event));
  }
  if (frozenOffsets.size) setFrozen(summaryRow.cells);
  const add = host.createEl('button', { cls: 'fe-base-add-row clickable-icon', attr: { type: 'button' } });
  setIcon(add, 'plus'); add.appendText('新记录'); add.addEventListener('click', () => surface.addRow());

  const mounted = new Map();
  const mountedByRowId = new Map();
  let grid = null;
  let windowStart = -1;
  let windowEnd = -1;
  let scrollFrame = 0;
  let destroyed = false;

  const mountItem = itemIndex => {
    const item = items[itemIndex];
    let entry;
    if (item.kind === 'record') {
      entry = createRecord(item);
      mountedByRowId.set(item.row.id, entry);
      grid?.applySelectionToEntry(entry);
    } else if (item.kind === 'group') {
      entry = createGroupRow(item.section);
    } else {
      entry = { element: buildGroupSummaryRow(item.rows) };
    }
    mounted.set(itemIndex, entry);
    return entry;
  };
  const unmountItem = itemIndex => {
    const entry = mounted.get(itemIndex);
    if (!entry) return;
    if (entry.rowId) {
      if (grid?.paintedCurrentCell && entry.element.contains(grid.paintedCurrentCell)) {
        grid.paintedCurrentCell = null;
      }
      mountedByRowId.delete(entry.rowId);
    }
    forgetRow(entry);
    mounted.delete(itemIndex);
  };

  const theadEl = head.parentElement;
  const renderWindow = (force = false) => {
    if (destroyed) return;
    if (!itemCount) {
      for (const idx of [...mounted.keys()]) unmountItem(idx);
      setSpacerHeight(topSpacer, 0);
      setSpacerHeight(bottomSpacer, 0);
      windowStart = -1;
      windowEnd = -1;
      return;
    }
    const theadH = theadEl.offsetHeight || 36;
    const viewportH = host.clientHeight || 800;
    const scrollTop = Math.max(0, (host.scrollTop || 0) - theadH);
    const firstVisible = indexAtOffset(scrollTop);
    const lastVisible = indexAtOffset(scrollTop + viewportH);
    const start = Math.max(0, firstVisible - OVERSCAN_ROWS);
    const end = Math.min(itemCount - 1, lastVisible + OVERSCAN_ROWS);
    if (!force && start === windowStart && end === windowEnd) return;

    let editingItemIndex = -1;
    if (surface.editingRowId) {
      const recIdx = recordIndexById.get(surface.editingRowId);
      if (recIdx !== undefined) editingItemIndex = dataRows[recIdx].itemIndex;
    }

    for (const idx of [...mounted.keys()]) {
      if ((idx < start || idx > end) && idx !== editingItemIndex) unmountItem(idx);
    }
    const newlyMounted = [];
    for (let idx = start; idx <= end; idx++) {
      if (!mounted.has(idx)) {
        mountItem(idx);
        newlyMounted.push(idx);
      }
    }

    const beforeNodes = [];
    const windowNodes = [];
    const afterNodes = [];
    const orderedKeys = [...mounted.keys()].sort((a, b) => a - b);
    for (const idx of orderedKeys) {
      const node = mounted.get(idx).element;
      if (idx < start) beforeNodes.push(node);
      else if (idx > end) afterNodes.push(node);
      else windowNodes.push(node);
    }
    placeNodes(tbody, [...beforeNodes, topSpacer.tr, ...windowNodes, bottomSpacer.tr, ...afterNodes]);

    if (rowHeightMode !== 'low' && table.isConnected && host.clientHeight > 0 && newlyMounted.length) {
      let minChanged = itemCount;
      let aboveDelta = 0;
      for (const idx of newlyMounted) {
        if (items[idx].kind !== 'record') continue;
        const measured = mounted.get(idx)?.element.offsetHeight || 0;
        if (measured > 0 && Math.abs(measured - heights[idx]) > 1) {
          const delta = measured - heights[idx];
          heights[idx] = measured;
          if (idx < firstVisible) aboveDelta += delta;
          if (idx < minChanged) minChanged = idx;
        }
      }
      if (minChanged < itemCount) {
        rebuildOffsets(minChanged);
        if (aboveDelta) host.scrollTop = Math.max(0, host.scrollTop + aboveDelta);
      }
    }

    setSpacerHeight(topSpacer, offsets[start]);
    setSpacerHeight(bottomSpacer, offsets[itemCount] - offsets[end + 1]);
    windowStart = start;
    windowEnd = end;
  };

  const ensureRecordMounted = (recordIndex, align = 'nearest') => {
    const item = dataRows[recordIndex];
    if (!item) return null;
    const itemIndex = item.itemIndex;
    const theadH = theadEl.offsetHeight || 36;
    const tfootH = tfoot.offsetHeight || 32;
    const viewportH = host.clientHeight || 800;
    const usableH = Math.max(60, viewportH - theadH - tfootH);
    const relTop = Math.max(0, (host.scrollTop || 0) - theadH);
    const top = offsets[itemIndex];
    const bottom = offsets[itemIndex + 1];
    if (align === 'center') {
      host.scrollTop = Math.max(0, top + (bottom - top) / 2 - usableH / 2);
    } else if (top < relTop) {
      host.scrollTop = Math.max(0, top);
    } else if (bottom > relTop + usableH) {
      host.scrollTop = Math.max(0, bottom - usableH);
    }
    renderWindow(true);
    return mounted.get(itemIndex) || null;
  };

  const onScroll = () => {
    if (scrollFrame || destroyed) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (surface.grid !== grid || !table.isConnected) return;
      renderWindow(false);
    });
  };
  host.addEventListener('scroll', onScroll, { passive: true });
  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { if (!destroyed && surface.grid === grid) renderWindow(true); })
    : null;
  resizeObserver?.observe(host);

  const adapter = {
    groupKeys,
    rowCount: () => dataRows.length,
    getRowData: index => dataRows[index]?.row || null,
    getRecordIndexById: rowId => recordIndexById.get(rowId),
    getMountedEntry: index => {
      const item = dataRows[index];
      return item ? mounted.get(item.itemIndex) || null : null;
    },
    getMountedEntries: () => mountedByRowId.values(),
    ensureRecordMounted,
    revealRow: id => {
      const position = recordIndexById.get(id);
      if (position === undefined) return null;
      return ensureRecordMounted(position, 'center')?.element || null;
    },
    syncRowSelection: changedIds => {
      const targets = changedIds
        ? changedIds.map(id => mountedByRowId.get(id)).filter(Boolean)
        : [...mountedByRowId.values()];
      for (const entry of targets) {
        const isSelected = surface.selected.has(entry.rowId);
        const isActive = surface.activeRowId === entry.rowId;
        entry.element.classList.toggle('is-selected', isSelected);
        entry.element.classList.toggle('is-active', isActive);
        entry.checkbox.checked = isSelected;
      }
    },
    syncViewport: () => renderWindow(true),
    destroy: () => {
      destroyed = true;
      if (scrollFrame) { window.cancelAnimationFrame(scrollFrame); scrollFrame = 0; }
      host.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
      resizeGuide.destroy();
      dropGuide.destroy();
    },
  };

  grid = new GridInteraction(surface, table, fields, adapter);
  surface.grid = grid;
  renderWindow(true);
  if (grid.end && !grid.paintedCurrentCell) grid.paint();
  if (!allRows.length) host.createDiv({ cls: 'fe-base-empty', text: doc.rows.length ? '当前筛选条件下没有记录。' : '还没有记录，点击“新记录”开始。' });
}
module.exports = { renderGrid, iconButton };
