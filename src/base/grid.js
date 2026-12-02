const { setIcon } = require('obsidian');
const { cellFill } = require('./conditions');
const { openFieldEditor } = require('./field-editor');
const { openActionMenu } = require('./panel');
const { GridInteraction } = require('./interaction');
const { isSystemTimeField } = require('./modified-time');
const { groupRows, effectiveGroupsForView, effectiveRowHeightForView, globalColorRulesForView, parentIdFor, fieldById, primaryField, gridFields, columnWidth, removeFieldFromGroup, summaryOptionsFor, computeSummary, TYPE_ICONS, applyOptionTagStyle, isUniversalOption } = require('./model');

const SCROLL_BATCH = 40;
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
    surface.renderToolbar(); surface.renderBody();
  });
  let title;
  for (const field of fields) {
    const td = tr.createEl('td'); td.dataset.fieldId = field.id; td.dataset.rowId = row.id; td.setAttribute('role', 'gridcell'); td.style.width = `${columnWidth(view, field)}px`; td.style.minWidth = td.style.width; td.classList.toggle('fe-base-checkbox-column', field.type === 'checkbox');
    if (isSystemTimeField(field)) td.setAttribute('aria-readonly', 'true');
    paintCell(td, cellFill(row, field, doc, view, extraColorRules));
    if (field === primary) {
      title = td.createDiv({ cls: 'fe-base-record-title' });
      title.appendChild(surface.cellEditor(row, field));
      const recordActions = title.createSpan({ cls: 'fe-base-record-actions' });
      iconButton(recordActions, '添加子项目', 'plus', () => surface.addSubRow(row));
    } else td.appendChild(surface.cellEditor(row, field));
  }
  return { element: tr, number, title };
}

function updateRecordOutline(surface, entry, record) {
  const { row, depth, number, childCount } = record;
  if (!entry.outline || entry.outline.number !== number) entry.number.textContent = number == null ? '' : String(number);
  if (!entry.outline || entry.outline.depth !== depth) entry.title.style.paddingLeft = `${depth * 22}px`;
  const kind = childCount ? 'parent' : depth ? 'child' : 'root';
  if (entry.outline?.kind !== kind) {
    entry.marker?.remove();
    entry.childCount?.remove();
    entry.marker = null;
    entry.childCount = null;
    if (kind === 'parent') {
      const key = surface.rowCollapseKey(row.id);
      const collapsed = surface.collapsedRows.has(key);
      const toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'fe-base-record-toggle clickable-icon';
      toggle.setAttribute('aria-label', collapsed ? '展开子项目' : '收起子项目');
      setIcon(toggle, collapsed ? 'chevron-right' : 'chevron-down');
      toggle.addEventListener('click', () => {
        collapsed ? surface.collapsedRows.delete(key) : surface.collapsedRows.add(key);
        surface.renderAfterCollapse();
      });
      entry.marker = toggle;
      entry.childCount = document.createElement('span');
      entry.childCount.className = 'fe-base-child-count';
      entry.title.prepend(entry.marker, entry.childCount);
    } else if (kind === 'child') {
      entry.marker = document.createElement('span');
      entry.marker.className = 'fe-base-record-branch';
      setIcon(entry.marker, 'corner-down-right');
      entry.title.prepend(entry.marker);
    }
  }
  if (entry.childCount && entry.outline?.childCount !== childCount) entry.childCount.textContent = String(childCount);
  entry.outline = { depth, number, kind, childCount };
}

function placeNodes(parent, nodes, cursor = parent.firstElementChild) {
  for (const node of nodes) {
    if (cursor !== node) parent.insertBefore(node, cursor);
    cursor = node.nextElementSibling;
  }
}

function installColumnResize(surface, table, th, field) {
  const handle = th.createDiv({ cls: 'fe-base-column-resizer', attr: { role: 'separator', 'aria-label': `调整${field.name}列宽`, 'aria-orientation': 'vertical', tabindex: '0' } });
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
    };
    handle.setPointerCapture(event.pointerId); handle.classList.add('is-resizing');
    const move = event => { width = Math.max(72, Math.round(original + event.clientX - startX)); paint(width); };
    const finish = event => {
      handle.classList.remove('is-resizing'); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', cancel);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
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
  const table = wrapper.createEl('table', { cls: 'fe-base-grid' }); table.dataset.rowHeight = effectiveRowHeightForView(doc, view, surface.primaryView);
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
      event.dataTransfer.setData('text/jdoc-base-field', field.id);
      event.dataTransfer.effectAllowed = 'move';
    });
    button.addEventListener('dragend', () => { for (const cell of table.querySelectorAll('.is-drag-over')) cell.classList.remove('is-drag-over'); });
    th.addEventListener('dragover', event => {
      if (field.id !== primaryField(doc).id && event.dataTransfer.types.includes('text/jdoc-base-field')) { event.preventDefault(); th.classList.add('is-drag-over'); }
    });
    th.addEventListener('dragleave', () => th.classList.remove('is-drag-over'));
    th.addEventListener('drop', event => {
      th.classList.remove('is-drag-over');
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
    installColumnResize(surface, table, th, field);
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
  const createSection = section => {
    const body = document.createElement('tbody');
    if (!section.group) return { body, rows: new Map(), rowNodes: [], renderedCount: 0 };
    const { group, key, level, collapsed, inherited, field } = section;
    const groupRow = body.createEl('tr', { cls: 'fe-base-group-row' }); groupRow.dataset.groupKey = key;
    const cell = groupRow.createEl('td', { attr: { colspan: fields.length + 1 } });
    const header = cell.createDiv({ cls: 'fe-base-group-header' });
    header.style.paddingLeft = (8 + level * 22) + 'px';
    const toggle = header.createEl('button', { cls: 'fe-base-group-toggle clickable-icon', attr: { type: 'button', 'aria-label': collapsed ? '展开分组' : '收起分组' } });
    setIcon(toggle, collapsed ? 'chevron-right' : 'chevron-down');
    if (group.option) applyOptionTagStyle(toggle.createSpan({ cls: 'fe-base-tag', text: group.label }), group.option.color, { isUniversal: isUniversalOption(field, group.option) });
    else toggle.createSpan({ text: group.label });
    const count = toggle.createSpan({ cls: 'fe-base-group-count' });
    toggle.addEventListener('click', () => { collapsed ? surface.collapsed.delete(key) : surface.collapsed.add(key); surface.renderAfterCollapse(); });
    if (!isSystemTimeField(field)) iconButton(header, '在此分组添加记录', 'plus', () => surface.addRow({ values: inherited }));
    const menu = header.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '分组更多操作' } });
    menu.addEventListener('click', event => surface.groupMenu(key, event));
    return { body, count };
  };
  const forgetRow = entry => {
    for (const tag of entry.element.querySelectorAll('.fe-base-multi-value')) surface.tagResizeObserver.unobserve(tag);
    entry.element.remove();
  };
  const createRecord = record => {
    const entry = renderRecord(surface, record.row, fields, primary);
    if (frozenOffsets.size) setFrozen(entry.element.cells);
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
  const rendered = new Map();
  const flat = !grouping.length && !allRows.some(row => parentIdFor(row, view));
  const sections = flat ? [] : collectSections();
  const rowPositions = new Map();
  let totalRows = flat ? allRows.length : 0;
  for (const section of sections) {
    for (const { row } of section.records || []) {
      if (!rowPositions.has(row.id)) rowPositions.set(row.id, totalRows);
      totalRows++;
    }
  }
  let renderedRowNodes = [];
  const reconcileSections = count => {
    const visibleSections = [];
    let remaining = count;
    for (const section of sections) {
      if (remaining === 0 && count < totalRows) break;
      if (section.group) { visibleSections.push(section); continue; }
      const records = section.records.slice(0, remaining);
      visibleSections.push({ ...section, records });
      remaining -= records.length;
    }
    const newBodies = [];
    let rebuilt = false;
    for (const section of visibleSections) {
      let entry = rendered.get(section.id);
      if (!entry) {
        entry = createSection(section);
        rendered.set(section.id, entry);
        newBodies.push(entry.body);
      }
      if (section.group) {
        const countText = section.total + ' 条';
        if (entry.count.textContent !== countText) entry.count.textContent = countText;
        continue;
      }
      if (entry.renderedCount === section.records.length) continue;
      if (entry.renderedCount < section.records.length) {
        const addedNodes = [];
        for (let index = entry.renderedCount; index < section.records.length; index++) {
          const record = section.records[index];
          const renderedRow = createRecord(record);
          entry.rows.set(record.row.id, renderedRow);
          updateRecordOutline(surface, renderedRow, record);
          addedNodes.push(renderedRow.element);
        }
        entry.body.append(...addedNodes);
        entry.rowNodes.push(...addedNodes);
        entry.renderedCount = section.records.length;
        renderedRowNodes = renderedRowNodes.concat(addedNodes);
        if (hasSummaries) {
          entry.summaryRow?.remove();
          const fullSection = sections.find(item => item.id === section.id);
          if (fullSection && entry.renderedCount === fullSection.records.length) {
            entry.summaryRow = buildGroupSummaryRow(fullSection.records.map(r => r.row));
            entry.body.append(entry.summaryRow);
          }
        }
      } else {
        rebuilt = true;
      }
    }
    if (newBodies.length) {
      const footer = table.querySelector('tfoot');
      if (footer) for (const body of newBodies) table.insertBefore(body, footer);
      else table.append(...newBodies);
    }
    if (rebuilt) {
      const ids = new Set(visibleSections.map(section => section.id));
      for (const [id, entry] of rendered) {
        if (ids.has(id)) continue;
        if (entry.rows) for (const record of entry.rows.values()) forgetRow(record);
        entry.body.remove();
        rendered.delete(id);
      }
      const bodies = [], rowNodes = [];
      for (const section of visibleSections) {
        const entry = rendered.get(section.id);
        bodies.push(entry.body);
        if (section.group) continue;
        const rowIds = new Set(section.records.map(record => record.row.id));
        for (const [id, old] of entry.rows) {
          if (rowIds.has(id)) continue;
          forgetRow(old);
          entry.rows.delete(id);
        }
        const nodes = [];
        for (const record of section.records) {
          let renderedRow = entry.rows.get(record.row.id);
          if (!renderedRow) {
            renderedRow = createRecord(record);
            entry.rows.set(record.row.id, renderedRow);
          }
          updateRecordOutline(surface, renderedRow, record);
          nodes.push(renderedRow.element);
        }
        placeNodes(entry.body, nodes);
        entry.rowNodes = nodes;
        entry.renderedCount = nodes.length;
        rowNodes.push(...nodes);
      }
      placeNodes(table, bodies, head.parentElement.nextElementSibling);
      renderedRowNodes = rowNodes;
    }
    return renderedRowNodes;
  };
  const flatBody = flat ? table.createEl('tbody') : null;
  let flatRows = [];
  const showRows = count => {
    if (!flatBody) return reconcileSections(count);
    const added = allRows.slice(flatRows.length, count).map((row, index) => {
      const record = { row, depth: 0, number: flatRows.length + index + 1, childCount: 0 };
      const entry = createRecord(record);
      updateRecordOutline(surface, entry, record);
      return entry.element;
    });
    flatBody.append(...added);
    flatRows = flatRows.concat(added);
    return flatRows;
  };
  let count = Math.min(surface.visibleLimit, totalRows);
  const grid = new GridInteraction(surface, table, fields, showRows(count));
  surface.grid = grid;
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
  let load, deferredLimit = 0, pendingScrollFrame = 0;
  const loadObserver = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    if (pendingScrollFrame) return;
    pendingScrollFrame = window.requestAnimationFrame(() => {
      pendingScrollFrame = 0;
      if (surface.grid !== grid || !table.isConnected || count >= totalRows) return;
      grid.showMore(count + SCROLL_BATCH);
      if (load && count < totalRows) {
        loadObserver.unobserve(load);
        loadObserver.observe(load);
      }
    });
  }, { root: host, rootMargin: '0px 0px 800px 0px' });
  surface.loadObserver = loadObserver;
  const observeMore = () => {
    if (count >= totalRows) {
      if (pendingScrollFrame) { window.cancelAnimationFrame(pendingScrollFrame); pendingScrollFrame = 0; }
      loadObserver.disconnect();
      load?.remove();
      load = null;
      return;
    }
    if (!load) {
      load = host.createEl('button', { cls: 'fe-base-load-more clickable-icon', attr: { type: 'button' } });
      load.addEventListener('pointerdown', event => { if (document.activeElement === table) event.preventDefault(); });
      load.addEventListener('click', event => { event.stopPropagation(); grid.showMore(surface.visibleLimit + 100); });
      loadObserver.observe(load);
    }
    load.textContent = `加载更多（已显示 ${count}/${totalRows} 条）`;
  };
  grid.showMore = limit => {
    if (surface.grid !== grid || !table.isConnected) return;
    if (surface.finishCellEdit) { deferredLimit = Math.max(deferredLimit, limit); return; }
    if (surface.visibleRecords?.rows !== allRows) {
      surface.visibleLimit = limit;
      surface.renderBody();
      return;
    }
    const next = Math.min(limit, totalRows);
    if (next <= count) return;
    surface.visibleLimit = next;
    count = next;
    grid.updateRows(showRows(count), true);
    observeMore();
  };
  grid.revealRow = (id, sourceIndex) => {
    const position = flat ? sourceIndex : rowPositions.get(id);
    if (position === undefined) return;
    if (position >= count) grid.showMore(Math.ceil((position + 1) / 100) * 100);
    return grid.rows.find(row => row.dataset.rowId === id);
  };
  table.addEventListener('focusout', () => queueMicrotask(() => {
    if (deferredLimit && !surface.finishCellEdit) {
      const limit = deferredLimit;
      deferredLimit = 0;
      grid.showMore(limit);
    }
  }));
  if (count < totalRows) observeMore();
  if (!allRows.length) host.createDiv({ cls: 'fe-base-empty', text: doc.rows.length ? '当前筛选条件下没有记录。' : '还没有记录，点击“新记录”开始。' });
}
module.exports = { renderGrid, iconButton };
