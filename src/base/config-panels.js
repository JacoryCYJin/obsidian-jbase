const { setIcon } = require('obsidian');
const { filtersForView, sortsForView, groupsForView, fieldById, isPrimaryView, globalFiltersForView, globalSortsForView, globalGroupsForView, globalColorRulesForView, effectiveColorRulesForView, inheritedRowHeightForView, effectiveRowHeightForView, optionById, kanbanGroupRule, primaryField, TYPE_ICONS, isHexColor, THEME_PALETTE } = require('./model');
const { isDateField, operatorsFor, RELATIVE_DATES, FILL_COLORS, conditionReady } = require('./conditions');
const { button, iconButton, select, segmented, input, reorder, openPanel } = require('./panel');
const { renderColorPicker } = require('./color-picker');
const { createDateInput } = require('./date-picker');

function changed(surface, refresh) { surface.configurationChanged(); if (refresh) refresh(); }
function fieldPicker(parent, label, value, fields, change) {
  return select(parent, label, value, [['', '选择条件'], ...fields.map(field => [field.id, field.name])], change);
}
function resolveFillColor(colorValue) {
  if (typeof colorValue === 'string') {
    const trimmed = colorValue.trim();
    if (/^#[0-9a-f]{3,8}$/i.test(trimmed) || /^(rgb|hsl)a?\(/i.test(trimmed)) return trimmed;
  }
  return FILL_COLORS.find(color => color[0] === colorValue)?.[2] || FILL_COLORS[0][2];
}
function conditionValue(parent, surface, rule, change) {
  const field = fieldById(surface.doc, rule.field);
  if (!field || ['empty', 'notEmpty'].includes(rule.operator)) return;
  if (field.type === 'checkbox') {
    const el = select(parent, '条件值', String(rule.value ?? ''), [['', '请选择'], ['true', '已勾选'], ['false', '未勾选']], change);
    el.classList.add('fe-base-col-val');
    return;
  }
  if (field.type === 'singleSelect' || field.type === 'multiSelect' || field.type === 'link') {
    const host = parent.createEl('details', { cls: 'fe-base-condition-values fe-base-col-val' });
    const values = Array.isArray(rule.value) ? rule.value : rule.value === '' || rule.value == null ? [] : [rule.value];
    const options = field.type === 'link' ? surface.doc.rows.map(row => ({ id: row.id, name: surface.display(surface.doc.fields.find(item => item.id === surface.doc.primaryFieldId), row.values[surface.doc.primaryFieldId]) })) : field.options;
    const summary = host.createEl('summary', { text: values.map(id => options.find(option => option.id === id || option.name === id)?.name || id).join('、') || '选择选项' });
    const list = host.createDiv({ cls: 'fe-base-condition-value-list' });
    for (const option of options) {
      const label = list.createEl('label');
      const checkbox = label.createEl('input', { attr: { type: 'checkbox' } }); checkbox.checked = values.includes(option.id) || values.includes(option.name);
      label.appendText(option.name);
      checkbox.addEventListener('change', () => {
        const next = new Set(Array.isArray(rule.value) ? rule.value : values);
        next.delete(option.name); checkbox.checked ? next.add(option.id) : next.delete(option.id);
        change([...next]); summary.textContent = [...next].map(id => options.find(option => option.id === id)?.name || id).join('、') || '选择选项';
      });
    }
    return;
  }
  if (isDateField(field)) {
    const wrap = parent.createDiv({ cls: 'fe-base-col-val fe-base-date-val' });
    const relative = RELATIVE_DATES.some(([id]) => id === rule.value);
    select(wrap, '日期范围', relative ? rule.value : 'exact', [['exact', '具体日期'], ...RELATIVE_DATES], value => change(value === 'exact' ? '' : value, true));
    if (!relative) createDateInput(wrap, { value: rule.value, label: '条件日期', inputClass: 'fe-base-config-input', onChange: val => change(val) });
    return;
  }
  const el = input(parent, '条件值', rule.value, change, field.type === 'number' ? 'number' : 'text');
  el.classList.add('fe-base-col-val');
}
function conditionControls(parent, surface, rule, refresh) {
  const fieldEl = fieldPicker(parent, '条件字段', rule.field, surface.doc.fields, value => {
    rule.field = value; rule.operator = operatorsFor(fieldById(surface.doc, value))[0][0]; rule.value = '';
    changed(surface, refresh);
  });
  fieldEl.classList.add('fe-base-col-field');
  if (!rule.field) return;
  const opEl = select(parent, '条件运算符', rule.operator, operatorsFor(fieldById(surface.doc, rule.field)), value => {
    rule.operator = value; changed(surface, refresh);
  });
  opEl.classList.add('fe-base-col-op');
  conditionValue(parent, surface, rule, (value, rebuild = false) => { rule.value = value; changed(surface, rebuild ? refresh : null); });
}
function saveAsView(parent, surface, close) {
  const row = parent.createDiv({ cls: 'fe-base-save-view-row' });
  button(row, '另存为新视图', () => { close(); surface.saveAsView(); }, null, 'fe-base-save-view');
}
function directionLabels(field) {
  if (field?.type === 'singleSelect' || field?.type === 'multiSelect') return [['asc', '选项顺序'], ['desc', '选项倒序']];
  if (field?.type === 'number' || isDateField(field)) return [['asc', '0 → 9'], ['desc', '9 → 0']];
  return [['asc', 'A → Z'], ['desc', 'Z → A']];
}
function describeFilterRule(doc, rule) {
  if (!rule) return '';
  if (Array.isArray(rule.conditions)) {
    const inner = rule.conditions.map(c => describeFilterRule(doc, c)).filter(Boolean);
    return inner.length ? `(${inner.join(rule.logic === 'or' ? ' 或 ' : ' 且 ')})` : '空条件组';
  }
  const field = fieldById(doc, rule.field);
  const opLabel = operatorsFor(field).find(([id]) => id === rule.operator)?.[1] || rule.operator || '';
  let valText = '';
  if (!['empty', 'notEmpty'].includes(rule.operator)) {
    if (['singleSelect', 'multiSelect', 'link'].includes(field?.type)) {
      const vals = Array.isArray(rule.value) ? rule.value : rule.value != null && rule.value !== '' ? [rule.value] : [];
      valText = vals.map(v => field.type === 'link'
        ? (doc.rows.find(r => r.id === v)?.values?.[doc.primaryFieldId] ?? v)
        : (optionById(field, v)?.name || v)).join('、');
    } else if (isDateField(field)) {
      valText = RELATIVE_DATES.find(([id]) => id === rule.value)?.[1] || String(rule.value ?? '');
    } else if (field?.type === 'checkbox') {
      valText = rule.value === true || rule.value === 'true' ? '已勾选' : rule.value === false || rule.value === 'false' ? '未勾选' : '';
    } else {
      valText = String(rule.value ?? '');
    }
  }
  return `${field?.name || '未选择字段'} ${opLabel}${valText ? ' ' + valText : ''}`.trim();
}
function addGlobalToggle(row, rule, onToggle) {
  const btn = iconButton(row, rule?.global ? '已同步到所有视图（点击取消全局）' : '同步到所有视图', 'globe', onToggle);
  btn.classList.add('fe-base-filter-global');
  btn.classList.toggle('is-active', !!rule?.global);
  btn.setAttribute('aria-pressed', String(!!rule?.global));
  return btn;
}
function renderInheritedBox(content, surface, close, title, items, renderItem) {
  if (!items.length) return;
  const box = content.createDiv({ cls: 'fe-base-inherited-filters' });
  const head = box.createDiv({ cls: 'fe-base-inherited-header' });
  head.createSpan({ text: title });
  button(head, '去修改', () => {
    close();
    surface.closeConfigPanel?.();
    surface.visibleLimit = 100;
    surface.resetScrollOnNextRender = true;
    surface.mutate(() => { surface.doc.activeViewId = surface.doc.views[0].id; });
  }, null, 'fe-base-link-action');
  const list = box.createDiv({ cls: 'fe-base-inherited-list' });
  for (const item of items) {
    const el = list.createDiv({ cls: 'fe-base-inherited-item' });
    renderItem(el, item);
  }
}
function describeFieldDirection(doc, rule) {
  const field = fieldById(doc, rule.field);
  const label = directionLabels(field).find(([id]) => id === (rule.direction || 'asc'))?.[1] || rule.direction || 'asc';
  return `${field?.name || '未知字段'} · ${label}`;
}
function describeColorRule(doc, rule) {
  const scope = rule.target === 'row' ? '整行' : rule.target === 'column' ? '整列' : '单元格';
  if (rule.target === 'column') return `${scope} · ${fieldById(doc, rule.field)?.name || '未选择字段'}`;
  return `${scope} · ${describeFilterRule(doc, rule)}`;
}
function openFilterPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '设置筛选条件', (content, close, refresh) => {
    const conditions = filtersForView(view);
    const primary = isPrimaryView(surface.doc, view);
    const inherited = !primary ? globalFiltersForView(surface.doc, view, surface.primaryView) : [];
    const edit = action => { view.filters = conditions; view.filter = null; action(); changed(surface, refresh); };
    renderInheritedBox(content, surface, close, `继承自数据库视图的全局筛选（${inherited.length} 条）`, inherited, (el, item) => {
      el.textContent = describeFilterRule(surface.doc, item);
    });
    const renderConditions = (host, rules, root = false) => {
      if (rules.length > 1 && root) {
        const logic = select(host, '条件关系', view.filterLogic || 'and', [['and', '满足以下全部条件'], ['or', '满足以下任一条件']], value => {
          view.filterLogic = value;
          changed(surface, refresh);
        });
        logic.classList.add('fe-base-filter-logic');
      }
      rules.forEach((rule, index) => {
        const row = host.createDiv({ cls: 'fe-base-config-row fe-base-filter-row' });
        if (rule.conditions) {
          const group = row.createDiv({ cls: 'fe-base-filter-group' });
          select(group, '条件组关系', rule.logic || 'and', [['and', '全部满足'], ['or', '任一满足']], value => { rule.logic = value; changed(surface, refresh); });
          renderConditions(group, rule.conditions);
          button(group, '添加条件', () => edit(() => rule.conditions.push({ field: '', operator: 'contains', value: '' })), 'plus', 'fe-base-link-action');
        } else conditionControls(row, surface, rule, refresh);
        if (root && primary) addGlobalToggle(row, rule, () => edit(() => { rule.global = !rule.global; }));
        iconButton(row, '删除条件', 'x', () => edit(() => rules.splice(index, 1)));
      });
    };
    renderConditions(content, conditions, true);
    const actions = content.createDiv({ cls: 'fe-base-config-actions' });
    button(actions, '添加条件', () => edit(() => conditions.push({ field: '', operator: 'contains', value: '' })), 'plus', 'fe-base-link-action');
    button(actions, '添加条件组', () => edit(() => conditions.push({ logic: 'and', conditions: [{ field: '', operator: 'contains', value: '' }] })), 'list-filter', 'fe-base-link-action');
    if (conditions.length) saveAsView(content, surface, close);
  }, true, { size: 'filter' });
}
function openSortPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '设置排序条件', (content, close, refresh) => {
    const sorts = sortsForView(view);
    const primary = isPrimaryView(surface.doc, view);
    const inherited = !primary ? globalSortsForView(surface.doc, view, surface.primaryView) : [];
    const edit = action => { delete view.autoSort; view.sorts = sorts; view.sort = null; action(); changed(surface, refresh); };
    renderInheritedBox(content, surface, close, `继承自数据库视图的全局排序（${inherited.length} 条）`, inherited, (el, item) => {
      el.textContent = describeFieldDirection(surface.doc, item);
    });
    sorts.forEach((sort, index) => {
      const row = content.createDiv({ cls: 'fe-base-config-row fe-base-sort-row' });
      reorder(content, row, sorts, index, () => edit(() => {}));
      const fieldSelect = fieldPicker(row, '排序字段', sort.field, surface.doc.fields.filter(field => field.id === sort.field || !sorts.some(item => item.field === field.id)), value => edit(() => { sort.field = value; }));
      fieldSelect.classList.add('fe-base-col-field-compact');
      segmented(row, '排序方向', sort.direction, directionLabels(fieldById(surface.doc, sort.field)), value => edit(() => { sort.direction = value; }));
      if (primary) addGlobalToggle(row, sort, () => edit(() => { sort.global = !sort.global; }));
      iconButton(row, '删除排序', 'x', () => edit(() => sorts.splice(index, 1)));
    });
    const available = surface.doc.fields.filter(field => !sorts.some(sort => sort.field === field.id));
    const add = fieldPicker(content, '添加排序条件', '', available, value => { if (value) edit(() => sorts.push({ field: value, direction: 'asc' })); }); add.classList.add('fe-base-add-select');
    add.disabled = !available.length;
    if (sorts.length) saveAsView(content, surface, close);
  }, false, { size: 'medium' });
}
function openGroupPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '设置分组条件', (content, close, refresh) => {
    const groups = groupsForView(view);
    const primary = isPrimaryView(surface.doc, view);
    const inherited = !primary ? globalGroupsForView(surface.doc, view, surface.primaryView) : [];
    const edit = action => { view.groups = groups; view.groupBy = ''; action(); changed(surface, refresh); };
    renderInheritedBox(content, surface, close, `继承自数据库视图的全局分组（${inherited.length} 条）`, inherited, (el, item) => {
      el.textContent = describeFieldDirection(surface.doc, item);
    });
    groups.forEach((group, index) => {
      const row = content.createDiv({ cls: 'fe-base-config-row fe-base-group-row-config' });
      reorder(content, row, groups, index, () => edit(() => {}));
      const fieldSelect = fieldPicker(row, '分组字段', group.field, surface.doc.fields.filter(field => field.id === group.field || !groups.some(item => item.field === field.id)), value => edit(() => { group.field = value; }));
      fieldSelect.classList.add('fe-base-col-field-compact');
      segmented(row, '分组顺序', group.direction || 'asc', directionLabels(fieldById(surface.doc, group.field)), value => edit(() => { group.direction = value; }));
      if (primary) addGlobalToggle(row, group, () => edit(() => { group.global = !group.global; }));
      iconButton(row, '删除分组', 'x', () => edit(() => groups.splice(index, 1)));
    });
    const available = surface.doc.fields.filter(field => !groups.some(group => group.field === field.id));
    const add = fieldPicker(content, '添加分组条件', '', available, value => { if (value) edit(() => groups.push({ field: value, direction: 'asc' })); }); add.classList.add('fe-base-add-select');
    add.disabled = !available.length;
    if (groups.length) saveAsView(content, surface, close);
  }, false, { size: 'medium' });
}
const ROW_HEIGHTS = [
  ['low', '低', 'M2 3h12v1.6H2V3zm0 3h12v1.6H2V6zm0 3h12v1.6H2V9zm0 3h12v1.6H2V12z'],
  ['medium', '中等', 'M2 3h12v2.4H2V3zm0 3.8h12v2.4H2V6.8zm0 3.8h12V13H2v-2.4z'],
  ['high', '高', 'M2 3h12v4.2H2V3zm0 5.8h12V13H2V8.8z'],
  ['extra', '超高', 'M2 3h12v10H2V3z'],
];
function openRowHeightPanel(surface, anchor) {
  surface.beginViewEdit();
  openPanel(surface, anchor, '设置行高', (content, close, refresh) => {
    const primary = isPrimaryView(surface.doc, surface.view);
    const inherited = inheritedRowHeightForView(surface.doc, surface.view, surface.primaryView);
    const activeHeight = effectiveRowHeightForView(surface.doc, surface.view, surface.primaryView);
    if (inherited) {
      const label = ROW_HEIGHTS.find(([id]) => id === inherited)?.[1] || inherited;
      renderInheritedBox(content, surface, close, '继承自数据库视图的全局行高', [label], (el, text) => { el.textContent = text; });
    }
    for (const [id, name, pathData] of ROW_HEIGHTS) {
      const element = button(content, '', () => { surface.view.rowHeight = id; changed(surface); close(); }, null, 'fe-base-config-option');
      const iconWrap = element.createSpan({ cls: 'fe-base-row-height-icon' });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', pathData);
      path.setAttribute('fill', 'currentColor');
      svg.appendChild(path);
      iconWrap.appendChild(svg);
      element.appendText(name);
      const isCurrent = activeHeight === id;
      element.classList.toggle('is-active', isCurrent);
      element.setAttribute('aria-pressed', String(isCurrent));
    }
    if (primary) {
      const on = !!surface.view.globalRowHeight;
      const globalBtn = button(content, on ? '已同步到所有视图' : '同步到所有视图', () => {
        surface.view.globalRowHeight = !surface.view.globalRowHeight;
        changed(surface, refresh);
      }, 'globe', `fe-base-config-option fe-base-rowheight-global${on ? ' is-active' : ''}`);
      globalBtn.setAttribute('aria-pressed', String(on));
    }
  }, false, { size: 'compact', subtleTitle: true });
}
function openColorPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '设置填色条件', (content, close, refresh) => {
    const rules = view.colorRules || [];
    const primary = isPrimaryView(surface.doc, view);
    const inherited = !primary ? globalColorRulesForView(surface.doc, view, surface.primaryView) : [];
    renderInheritedBox(content, surface, close, `继承自数据库视图的全局填色（${inherited.length} 条）`, inherited, (el, rule) => {
      const dot = el.createSpan({ cls: 'fe-base-inherited-swatch' });
      dot.style.backgroundColor = resolveFillColor(rule.color);
      el.createSpan({ text: describeColorRule(surface.doc, rule) });
    });
    rules.forEach((rule, index) => {
      const row = content.createDiv({ cls: 'fe-base-config-row fe-base-color-row' });
      reorder(content, row, rules, index, () => changed(surface, refresh));
      const colors = row.createEl('details', { cls: 'fe-base-color-picker' });
      const swatch = colors.createEl('summary', { attr: { 'aria-label': '设置填色颜色' } });
      swatch.style.backgroundColor = resolveFillColor(rule.color);
      const palette = colors.createDiv({ cls: 'fe-base-color-options' });
      const repositionPalette = () => {
        const triggerRect = swatch.getBoundingClientRect(), paletteRect = palette.getBoundingClientRect();
        palette.style.left = `${Math.max(8, Math.min(triggerRect.left, window.innerWidth - paletteRect.width - 8))}px`;
        palette.style.top = `${triggerRect.bottom + paletteRect.height + 6 > window.innerHeight ? Math.max(8, triggerRect.top - paletteRect.height - 6) : triggerRect.bottom + 6}px`;
      };
      colors.addEventListener('toggle', () => {
        if (!colors.open) return;
        for (const other of content.querySelectorAll('.fe-base-color-picker[open]')) {
          if (other !== colors) other.open = false;
        }
        repositionPalette();
      });
      for (const [id, name, value] of FILL_COLORS) {
        const option = button(palette, name, () => { rule.color = id; swatch.style.backgroundColor = value; colors.open = false; changed(surface); });
        option.style.backgroundColor = value;
      }
      const bold = palette.createEl('label'); bold.appendText('文字加粗');
      const toggle = bold.createEl('input', { attr: { type: 'checkbox' } }); toggle.checked = !!rule.bold;
      const field = fieldById(surface.doc, rule.field);
      toggle.disabled = !!field && ['singleSelect', 'multiSelect', 'checkbox', 'link'].includes(field.type);
      toggle.addEventListener('change', () => { rule.bold = toggle.checked; changed(surface); });
      const customActive = isHexColor(rule.color);
      const customToggle = palette.createEl('button', {
        cls: `fe-base-field-color-custom ${customActive ? 'is-active' : ''}`,
        attr: { type: 'button', 'aria-expanded': 'false' },
      });
      customToggle.createSpan({ cls: 'fe-base-field-color-wheel' });
      customToggle.createSpan({ cls: 'fe-base-field-color-custom-label', text: '自定义颜色' });
      const customArrow = customToggle.createSpan({ cls: 'fe-base-field-color-custom-arrow' });
      setIcon(customArrow, 'chevron-down');
      const customBody = palette.createDiv({ cls: 'fe-base-field-color-custom-body', attr: { hidden: '' } });
      customToggle.addEventListener('click', () => {
        const expanding = customBody.hasAttribute('hidden');
        customBody.toggleAttribute('hidden', !expanding);
        customToggle.setAttribute('aria-expanded', String(expanding));
        if (expanding) {
          customBody.replaceChildren();
          renderColorPicker(customBody, customActive ? rule.color : '#f9efc3', {
            label: '预览',
            onInput: hex => {
              rule.color = hex;
              swatch.style.backgroundColor = hex;
              customToggle.classList.add('is-active');
              changed(surface);
            },
            onApply: hex => {
              rule.color = hex;
              swatch.style.backgroundColor = hex;
              colors.open = false;
              changed(surface);
            },
          });
        }
        repositionPalette();
      });
      const targetEl = select(row, '填色范围', rule.target, [['cell', '单元格'], ['row', '整行'], ['column', '整列']], value => { rule.target = value; changed(surface, refresh); });
      targetEl.classList.add('fe-base-col-scope');
      if (rule.target === 'column') {
        const colField = fieldPicker(row, '填色字段', rule.field, surface.doc.fields, value => { rule.field = value; changed(surface, refresh); });
        colField.classList.add('fe-base-col-field-grow');
      } else conditionControls(row, surface, rule, refresh);
      if (primary) addGlobalToggle(row, rule, () => { rule.global = !rule.global; changed(surface, refresh); });
      iconButton(row, '删除填色条件', 'x', () => { rules.splice(index, 1); changed(surface, refresh); });
    });
    const actions = content.createDiv({ cls: 'fe-base-config-actions' });
    const add = button(actions, '添加条件', () => {
      view.colorRules = rules; rules.push({ target: 'cell', field: '', operator: 'contains', value: '', color: 'yellow' }); changed(surface, refresh);
    }, 'plus', 'fe-base-link-action');
    add.disabled = rules.length >= 50;
  }, true, { size: 'color' });
}
function colorRuleCount(view, doc = null, primaryView = null) {
  const rules = doc ? effectiveColorRulesForView(doc, view, primaryView) : (view.colorRules || []);
  return rules.filter(rule => (rule.target === 'column' ? !!rule.field : conditionReady(rule))).length;
}
function openKanbanGroupMenu(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '选择分组依据', (content, close, refresh) => {
    const active = kanbanGroupRule(surface.doc, view, surface.primaryView);
    const choiceFields = surface.doc.fields.filter(field => field.type === 'singleSelect' || field.type === 'multiSelect');
    const candidates = choiceFields.length ? choiceFields : surface.doc.fields;
    for (const field of candidates) {
      const isCurrent = active.field?.id === field.id;
      const item = button(content, field.name, () => {
        const direction = active.field?.id === field.id ? active.direction : 'asc';
        view.groups = [{ field: field.id, direction }];
        view.groupBy = field.id;
        changed(surface);
        close();
      }, TYPE_ICONS[field.type] || 'type', `fe-base-config-option${isCurrent ? ' is-active' : ''}`);
      item.setAttribute('aria-pressed', String(isCurrent));
    }
    if (active.field) {
      const orderRow = content.createDiv({ cls: 'fe-base-config-footer' });
      segmented(orderRow, '分组排序', active.direction, directionLabels(active.field), nextDir => {
        view.groups = [{ field: active.field.id, direction: nextDir }];
        view.groupBy = active.field.id;
        changed(surface, refresh);
      });
    }
  }, false, { size: 'field', subtleTitle: true });
}
function openCalendarDateMenu(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '日历依据字段', (content, close) => {
    const dateFields = surface.doc.fields.filter(isDateField);
    const activeId = (view.dateFieldId && fieldById(surface.doc, view.dateFieldId)?.id)
      || dateFields.find(item => item.type === 'date')?.id
      || dateFields[0]?.id
      || '';
    if (!dateFields.length) {
      content.createDiv({ cls: 'fe-base-empty', text: '暂无日期字段' });
      return;
    }
    for (const field of dateFields) {
      const isCurrent = field.id === activeId;
      const item = button(content, field.name, () => {
        view.dateFieldId = field.id;
        changed(surface);
        close();
      }, TYPE_ICONS[field.type] || 'calendar', `fe-base-config-option${isCurrent ? ' is-active' : ''}`);
      item.setAttribute('aria-pressed', String(isCurrent));
    }
  }, false, { size: 'field', subtleTitle: true });
}
const GANTT_SWATCHES = THEME_PALETTE.map(c => c.deep);

function openGanttSettingsPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '甘特图配置', (content, close, refresh) => {
    const dateFields = surface.doc.fields.filter(isDateField);
    const pureDates = dateFields.filter(item => item.type === 'date');
    const selectFields = surface.doc.fields.filter(item => item.type === 'singleSelect');
    const startId = (view.startFieldId && fieldById(surface.doc, view.startFieldId)?.id)
      || pureDates[0]?.id || dateFields[0]?.id || '';
    const endId = (view.endFieldId && fieldById(surface.doc, view.endFieldId)?.id)
      || pureDates[1]?.id || startId;
    const titleId = (view.titleFieldId && fieldById(surface.doc, view.titleFieldId)?.id)
      || primaryField(surface.doc)?.id || surface.doc.fields[0]?.id || '';
    const colorMode = view.ganttColorMode || (view.colorFieldId ? 'field' : (selectFields.length ? 'field' : 'custom'));
    const colorId = (view.colorFieldId && fieldById(surface.doc, view.colorFieldId)?.id)
      || selectFields.find(item => item.id === 'status')?.id
      || selectFields[0]?.id || '';
    const customColor = view.ganttCustomColor || GANTT_SWATCHES[0];

    const addSettingRow = (labelText, controlBuilder) => {
      const row = content.createDiv({ cls: 'fe-base-view-config-row fe-base-gantt-setting-row' });
      row.createSpan({ cls: 'fe-base-config-label', text: labelText });
      controlBuilder(row);
    };
    addSettingRow('开始日期', row => {
      select(row, '开始日期', startId, dateFields.map(field => [field.id, field.name]), value => {
        view.startFieldId = value;
        changed(surface, refresh);
      });
    });
    addSettingRow('结束日期', row => {
      select(row, '结束日期', endId, dateFields.map(field => [field.id, field.name]), value => {
        view.endFieldId = value;
        changed(surface, refresh);
      });
    });
    addSettingRow('标题展示', row => {
      select(row, '标题展示', titleId, surface.doc.fields.map(field => [field.id, field.name]), value => {
        view.titleFieldId = value;
        changed(surface, refresh);
      });
    });
    addSettingRow('颜色显示', row => {
      select(row, '颜色显示', colorMode, [
        ['custom', '自定义颜色'],
        ['field', '跟随字段颜色'],
        ['condition', '按条件填色'],
      ], value => {
        view.ganttColorMode = value;
        if (value === 'field' && !view.colorFieldId && colorId) view.colorFieldId = colorId;
        changed(surface, refresh);
      });
    });

    if (colorMode === 'custom') {
      const swatchRow = content.createDiv({ cls: 'fe-base-gantt-swatches' });
      for (const hex of GANTT_SWATCHES) {
        const active = customColor.toLowerCase() === hex.toLowerCase();
        const swatch = swatchRow.createEl('button', {
          cls: `fe-base-gantt-swatch clickable-icon${active ? ' is-active' : ''}`,
          attr: { type: 'button', 'aria-label': `选择颜色 ${hex}`, 'aria-pressed': String(active) },
        });
        swatch.style.backgroundColor = hex;
        if (active) setIcon(swatch, 'check');
        swatch.addEventListener('click', () => {
          view.ganttColorMode = 'custom';
          view.ganttCustomColor = hex;
          changed(surface, refresh);
        });
      }
    } else if (colorMode === 'field') {
      addSettingRow('颜色字段', row => {
        select(
          row,
          '颜色字段',
          colorId,
          selectFields.length ? selectFields.map(field => [field.id, field.name]) : [['', '暂无单选字段']],
          value => {
            view.colorFieldId = value;
            changed(surface, refresh);
          },
        );
      });
    } else if (colorMode === 'condition') {
      const condRow = content.createDiv({ cls: 'fe-base-view-config-row fe-base-gantt-setting-row' });
      const count = colorRuleCount(view, surface.doc, surface.primaryView);
      condRow.createSpan({ cls: 'fe-base-config-label', text: count ? `已启用 ${count} 条填色规则` : '尚未配置填色规则' });
      button(condRow, '去设置填色条件', () => {
        close();
        openColorPanel(surface, anchor);
      }, null, 'fe-base-link-action');
    }

    const footer = content.createDiv({ cls: 'fe-base-config-footer fe-base-gantt-workdays-row' });
    footer.createSpan({ cls: 'fe-base-config-label', text: '仅计算工作日' });
    const on = !!view.ganttWorkdaysOnly;
    const toggle = footer.createEl('button', {
      cls: `fe-base-switch clickable-icon${on ? ' is-checked' : ''}`,
      attr: { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': '仅计算工作日' },
    });
    toggle.addEventListener('click', () => {
      view.ganttWorkdaysOnly = !view.ganttWorkdaysOnly;
      changed(surface, refresh);
    });
  }, false, { size: 'view' });
}
module.exports = {
  openFilterPanel, openSortPanel, openGroupPanel, openRowHeightPanel, openColorPanel,
  colorRuleCount, fieldPicker, openKanbanGroupMenu, openCalendarDateMenu, openGanttSettingsPanel,
};
