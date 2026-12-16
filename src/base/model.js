const { matchesCondition, matchesConditions, dayString, isDateField, isNumericField } = require('./conditions');
const { MODIFIED_TIME, CREATED_TIME, isSystemTimeField } = require('./modified-time');
const { attachmentValues } = require('./attachment-values');
const FIELD_TYPE_GROUPS = [
  ['常规', [
    ['text', '文本'],
    ['singleSelect', '单选'],
    ['multiSelect', '多选'],
    ['date', '日期'],
    ['number', '数字'],
    ['checkbox', '复选框'],
    ['url', '超链接'],
    ['attachment', '附件'],
  ]],
  ['业务', [
    ['progress', '进度'],
    ['currency', '货币'],
    ['rating', '评分'],
  ]],
  ['高级', [
    ['link', '单向关联（本表）'],
    [CREATED_TIME, '创建时间'],
    [MODIFIED_TIME, '最后更新时间'],
  ]],
];
const FIELD_TYPES = FIELD_TYPE_GROUPS.flatMap(([, items]) => items);
const TYPE_ICONS = {
  text: 'type',
  singleSelect: 'circle-dot',
  multiSelect: 'list-checks',
  date: 'calendar',
  number: 'hash',
  checkbox: 'square-check',
  url: 'link-2',
  attachment: 'paperclip',
  progress: 'gauge',
  currency: 'circle-dollar-sign',
  rating: 'star',
  link: 'arrow-up-right',
  [CREATED_TIME]: 'calendar-plus',
  [MODIFIED_TIME]: 'history',
};
const CURRENCIES = [
  ['CNY', '¥', '人民币'], ['USD', '$', '美元'], ['EUR', '€', '欧元'], ['GBP', '£', '英镑'],
  ['AED', 'dh', '阿联酋迪拉姆'], ['AUD', '$', '澳大利亚元'], ['BRL', 'R$', '巴西雷亚尔'], ['CAD', '$', '加拿大元'],
  ['CHF', 'CHF', '瑞士法郎'], ['HKD', '$', '港元'], ['INR', '₹', '印度卢比'], ['IDR', 'Rp', '印尼盾'],
  ['JPY', '¥', '日元'], ['KRW', '₩', '韩元'], ['MOP', 'MOP$', '澳门元'], ['MXN', '$', '墨西哥比索'],
  ['MYR', 'RM', '马来西亚令吉'], ['PHP', '₱', '菲律宾比索'], ['PLN', 'zł', '波兰兹罗提'], ['RUB', '₽', '俄罗斯卢布'],
  ['SGD', '$', '新加坡元'], ['THB', '฿', '泰国铢'], ['TRY', '₺', '土耳其里拉'], ['TWD', 'NT$', '新台币'], ['VND', '₫', '越南盾'],
];
const THEME_PALETTE = [
  { id: 'blue', name: '克莱因蓝', deep: '#002FA7', light: '#D6DEF1' },
  { id: 'red', name: '朱砂红', deep: '#C83E37', light: '#F6E0DF' },
  { id: 'orange', name: '落日橙', deep: '#D96B27', light: '#F9E7DC' },
  { id: 'yellow', name: '赭石黄', deep: '#C89214', light: '#F6EDD9' },
  { id: 'green', name: '松石绿', deep: '#146C5E', light: '#D9E7E5' },
  { id: 'purple', name: '鸢尾紫', deep: '#5B3CC4', light: '#E5E0F6' },
  { id: 'gray', name: '石墨灰', deep: '#4B5563', light: '#E2E4E6' },
];
const RATING_ICONS = [
  ['star', '星星', 'star', '#C89214'],
  ['heart', '爱心', 'heart', '#C83E37'],
  ['thumbs-up', '点赞', 'thumbs-up', '#D96B27'],
  ['flame', '火苗', 'flame', '#C83E37'],
  ['smile', '笑脸', 'smile', '#D96B27'],
  ['zap', '闪电', 'zap', '#002FA7'],
  ['flower', '花朵', 'flower-2', '#5B3CC4'],
  ['nps', '数字', 'hash', '#4B5563'],
];
const PROGRESS_COLORS = [
  ...THEME_PALETTE.map(c => [c.id, c.name, c.deep]),
  ...THEME_PALETTE.map(c => [`grad-${c.id}`, `${c.name}渐变`, `linear-gradient(90deg, ${c.light}, ${c.deep})`]),
];
const DATE_FORMATS = [
  ['slash', '2026/01/30'],
  ['slash-hm', '2026/01/30 14:00'],
  ['slash-hm-tz', '2026/01/30 14:00 (GMT+8)'],
  ['dash', '2026-01-30'],
  ['dash-hm', '2026-01-30 14:00'],
  ['dash-hm-tz', '2026-01-30 14:00 (GMT+8)'],
  ['md', '01-30'],
  ['mdy', '01/30/2026'],
  ['dmy', '30/01/2026'],
];
const SUMMARY_OPTIONS = [
  ['none', '无'],
  ['count', '总计'],
  ['filled', '已填写'],
  ['empty', '未填写'],
  ['percentFilled', '已填写占比'],
  ['percentEmpty', '未填写占比'],
];
const NUMERIC_SUMMARY_OPTIONS = [
  ['sum', '求和'],
  ['avg', '平均值'],
  ['max', '最大值'],
  ['min', '最小值'],
];
function currencySymbol(code) { return (CURRENCIES.find(([id]) => id === code) || CURRENCIES[0])[1]; }
function ratingRange(field) {
  const min = field?.ratingMin === 0 ? 0 : 1;
  const max = Math.max(min || 1, Math.min(10, Number(field?.ratingMax) || 5));
  return [min, max];
}
function urlParts(value) {
  if (!value) return { url: '', text: '' };
  if (typeof value === 'object') return { url: String(value.url || ''), text: String(value.text || '') };
  return { url: String(value), text: '' };
}
function progressPercent(field, value) {
  const num = Number(value);
  if (value === '' || value == null || !Number.isFinite(num)) return 0;
  if (field?.customProgress) {
    const start = Number(field.progressStart) || 0;
    const target = Number(field.progressTarget ?? 100);
    if (target === start) return num >= target ? 100 : 0;
    return Math.max(0, Math.min(100, ((num - start) / (target - start)) * 100));
  }
  return Math.max(0, Math.min(100, num));
}
let sequence = 0;
function uid(prefix) { sequence += 1; return `${prefix}_${Date.now().toString(36)}_${sequence.toString(36)}`; }
function emptyValue(field) { return ['multiSelect', 'link', 'attachment'].includes(field.type) ? [] : field.type === 'checkbox' ? false : ''; }
function createField(name = '新字段', type = 'text', options = []) {
  return { id: uid('field'), name, type, width: type === 'text' ? 220 : 150, options: options.map((option, index) => typeof option === 'string' ? { id: uid('option'), name: option, color: ['gray', 'blue', 'green', 'orange', 'purple'][index % 5] } : option) };
}
function validDefaultValue(field) {
  if (field.type === 'attachment') return [];
  if (field.type === 'singleSelect') {
    const validIds = new Set((field.options || []).map(o => o.id));
    return typeof field.defaultValue === 'string' && validIds.has(field.defaultValue) ? field.defaultValue : '';
  }
  if (field.type === 'multiSelect') {
    const validIds = new Set((field.options || []).map(o => o.id));
    return Array.isArray(field.defaultValue) ? field.defaultValue.filter(id => typeof id === 'string' && validIds.has(id)) : [];
  }
  return field.defaultValue ?? emptyValue(field);
}
function createRow(fields, values = {}) {
  const now = new Date();
  return {
    id: uid('row'),
    values: Object.fromEntries(fields.map(field => {
      if (Object.hasOwn(values, field.id) && values[field.id] !== undefined) return [field.id, values[field.id]];
      if (field.type === CREATED_TIME) return [field.id, now.toISOString()];
      if (field.type === 'date' && field.defaultValue === 'now') return [field.id, dayString(now, field.timezone || 'Asia/Shanghai')];
      return [field.id, JSON.parse(JSON.stringify(validDefaultValue(field)))];
    })),
  };
}
function createView(type = 'grid', name) {
  const defaultNames = { grid: '表格视图', kanban: '看板视图', calendar: '日历视图', gantt: '甘特视图' };
  return { id: uid('view'), name: name || defaultNames[type] || '表格视图', type, groupBy: type === 'kanban' ? 'status' : '', filter: null, sort: null, search: '', rowHeight: 'low' };
}
function createEmptyDocument(name = '未命名多维表格') {
  const title = { id: 'title', name: '标题', type: 'text', width: 240, options: [] };
  const status = { id: 'status', name: '状态', type: 'singleSelect', width: 140, options: [{ id: 'todo', name: '未开始', color: 'gray' }, { id: 'doing', name: '进行中', color: 'blue' }, { id: 'done', name: '已完成', color: 'green' }] };
  return { version: 1, name, fields: [title, status], rows: [], views: [{ id: 'grid', name: '表格视图', type: 'grid', groupBy: '', filter: null, sort: null, search: '' }, { id: 'board', name: '状态看板', type: 'kanban', groupBy: 'status', filter: null, sort: null, search: '' }], activeViewId: 'grid' };
}
function normalizeDocument(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.fields) || !Array.isArray(value.rows) || !Array.isArray(value.views)) throw new Error('多维表格文档结构无效。');
  if (value.version > 1) throw new Error('此文档需要较新版本的插件，请先升级插件。');
  value.version ||= 1; value.name ||= '未命名多维表格';
  value.id ||= uid('table');
  value.fields.forEach(field => {
    field.id ||= uid('field'); field.name ||= '未命名字段'; field.width ||= 150; field.options ||= [];
    if (field.type !== 'multiSelect') delete field.universalOptionId;
    else if (field.universalOptionId) {
      const idx = field.options.findIndex(option => option.id === field.universalOptionId);
      if (idx < 0) delete field.universalOptionId;
      else if (idx > 0) field.options.unshift(field.options.splice(idx, 1)[0]);
    }
  });
  value.rows.forEach(row => { row.id ||= uid('row'); row.parentId ||= null; row.values ||= {}; });
  for (const field of value.fields.filter(field => field.type === 'attachment')) {
    for (const row of value.rows) row.values[field.id] = attachmentValues(row.values[field.id]);
  }
  value.views.forEach(view => { view.id ||= uid('view'); view.search ||= ''; });
  if (!value.views.length) value.views.push(createView());
  if (!value.views.some(view => view.id === value.activeViewId)) value.activeViewId = value.views[0].id;
  for (const [name, items] of [['字段', value.fields], ['记录', value.rows], ['视图', value.views]]) {
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error(`${name} ID 重复，请从备份恢复。`);
  }
  if (!value.fields.length) throw new Error('多维表格至少需要一个字段。');
  value.primaryFieldId ||= value.fields.find(field => field.id === 'title')?.id || value.fields[0].id;
  if (!value.fields.some(field => field.id === value.primaryFieldId)) throw new Error('主字段不存在，请检查文档结构。');
  return value;
}
function normalizeBaseDocument(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.tables)) throw new Error('多维表格容器结构无效。');
  if (value.version > 2) throw new Error('此文档需要较新版本的插件，请先升级插件。');
  if (!value.tables.length) throw new Error('多维表格至少需要一个数据表。');
  value.version = 2; value.id ||= uid('base'); value.name ||= '未命名多维表格';
  for (const table of value.tables) normalizeDocument(table);
  if (new Set(value.tables.map(table => table.id)).size !== value.tables.length) throw new Error('数据表 ID 重复，请从备份恢复。');
  if (!value.tables.some(table => table.id === value.activeTableId)) value.activeTableId = value.tables[0].id;
  value.dashboards = Array.isArray(value.dashboards) ? value.dashboards : [];
  if (value.activeDashboardId && !value.dashboards.some(dashboard => dashboard.id === value.activeDashboardId)) value.activeDashboardId = null;
  const validSourceIds = new Set([
    ...value.tables.map(table => table.id),
    ...value.dashboards.map(dashboard => dashboard.id),
  ]);
  const seenGroupIds = new Set();
  const seenItemIds = new Set();
  value.sourceGroups = (Array.isArray(value.sourceGroups) ? value.sourceGroups : [])
    .filter(group => group && typeof group === 'object')
    .map(group => {
      let id = String(group.id || '').trim() || uid('grp');
      while (seenGroupIds.has(id)) id = uid('grp');
      seenGroupIds.add(id);
      const itemIds = [];
      for (const rawId of Array.isArray(group.itemIds) ? group.itemIds : []) {
        const itemId = String(rawId || '');
        if (!validSourceIds.has(itemId) || seenItemIds.has(itemId)) continue;
        seenItemIds.add(itemId);
        itemIds.push(itemId);
      }
      return {
        id,
        name: String(group.name || '').trim() || '未命名分类',
        collapsed: Boolean(group.collapsed),
        itemIds,
      };
    });
  return value;
}
function createEmptyBase(name = '未命名多维表格') {
  const table = normalizeDocument(createEmptyDocument('数据表'));
  return normalizeBaseDocument({ version: 2, id: uid('base'), name, activeTableId: table.id, tables: [table] });
}
function createBaseFromTables(name, documents) {
  if (!documents.length) throw new Error('至少选择一张数据表。');
  const tables = documents.map(document => JSON.parse(JSON.stringify(document)));
  for (const table of tables) normalizeDocument(JSON.parse(JSON.stringify(table)));
  const base = { version: 2, id: uid('base'), name, activeTableId: tables[0].id, tables };
  normalizeBaseDocument(JSON.parse(JSON.stringify(base)));
  return base;
}
function duplicateTableDocument(table) {
  const copy = JSON.parse(JSON.stringify(table));
  const fieldIds = new Map(copy.fields.map(field => [field.id, uid('field')]));
  const rowIds = new Map(copy.rows.map(row => [row.id, uid('row')]));
  const viewIds = new Map(copy.views.map(view => [view.id, uid('view')]));
  const optionIds = new Map();
  copy.id = uid('table'); copy.name = table.name + ' 副本';
  for (const field of copy.fields) {
    field.id = fieldIds.get(field.id);
    if (field.tableId === table.id) field.tableId = copy.id;
    for (const option of field.options || []) {
      const id = uid('option'); optionIds.set(option.id, id); option.id = id;
    }
    if (['singleSelect', 'multiSelect'].includes(field.type)) {
      if (Array.isArray(field.defaultValue)) field.defaultValue = field.defaultValue.map(id => optionIds.get(id) || id);
      else if (field.defaultValue) field.defaultValue = optionIds.get(field.defaultValue) || field.defaultValue;
    }
  }
  for (const row of copy.rows) {
    row.id = rowIds.get(row.id); row.parentId = rowIds.get(row.parentId) || null;
    const values = {};
    for (const field of copy.fields) {
      const sourceField = table.fields.find(item => fieldIds.get(item.id) === field.id);
      if (!Object.hasOwn(row.values, sourceField.id)) continue;
      let value = JSON.parse(JSON.stringify(row.values[sourceField.id]));
      if (['singleSelect', 'multiSelect'].includes(field.type)) {
        if (Array.isArray(value)) value = value.map(id => optionIds.get(id) || id);
        else if (value) value = optionIds.get(value) || value;
      } else if (field.type === 'link' && Array.isArray(value)) value = value.map(id => rowIds.get(id) || id);
      values[field.id] = value;
    }
    row.values = values;
  }
  const mapRule = rule => {
    if (!rule) return rule;
    const next = { ...rule, field: fieldIds.get(rule.field) || rule.field };
    const sourceField = table.fields.find(field => field.id === rule.field);
    if (sourceField && ['singleSelect', 'multiSelect'].includes(sourceField.type) && Object.hasOwn(rule, 'value')) {
      if (Array.isArray(rule.value)) next.value = rule.value.map(id => optionIds.get(id) || id);
      else if (rule.value) next.value = optionIds.get(rule.value) || rule.value;
    }
    if (rule.conditions) next.conditions = rule.conditions.map(mapRule);
    return next;
  };
  for (const view of copy.views) {
    view.id = viewIds.get(view.id);
    for (const key of ['groupBy', 'parentFieldId', 'frozenFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'colorFieldId', 'titleFieldId']) if (view[key]) view[key] = fieldIds.get(view[key]) || view[key];
    for (const key of ['hiddenFields', 'fieldOrder']) if (view[key]) view[key] = view[key].map(id => fieldIds.get(id) || id);
    for (const key of ['filter', 'sort']) if (view[key]) view[key] = mapRule(view[key]);
    for (const key of ['filters', 'sorts', 'groups', 'colorRules']) if (view[key]) view[key] = view[key].map(mapRule);
    if (view.columnWidths) view.columnWidths = Object.fromEntries(Object.entries(view.columnWidths).map(([id, width]) => [fieldIds.get(id) || id, width]));
    if (view.rowOrder) view.rowOrder = view.rowOrder.map(id => rowIds.get(id) || id);
  }
  copy.activeViewId = viewIds.get(copy.activeViewId) || copy.views[0].id;
  copy.primaryFieldId = fieldIds.get(copy.primaryFieldId) || copy.fields[0].id;
  for (const group of copy.fieldGroups || []) {
    group.id = uid('field-group'); group.fields = group.fields.map(id => fieldIds.get(id) || id);
  }
  return copy;
}
function activeTable(base) { return base.tables.find(table => table.id === base.activeTableId) || base.tables[0]; }
function primaryField(data) { return fieldById(data, data.primaryFieldId) || data.fields[0]; }
function orderedFields(data, view) {
  const ordered = (view.fieldOrder || []).map(id => fieldById(data, id)).filter(Boolean);
  const fields = [...new Set([...ordered, ...data.fields])];
  const primary = primaryField(data), result = [], visited = new Set();
  for (const field of [primary, ...fields.filter(field => field.id !== primary.id)]) {
    if (visited.has(field.id)) continue;
    const group = data.fieldGroups?.find(group => group.fields.includes(field.id));
    const members = group ? [primary, ...fields.filter(field => field !== primary)].filter(field => group.fields.includes(field.id)) : [field];
    for (const member of members) if (!visited.has(member.id)) { result.push(member); visited.add(member.id); }
  }
  return result;
}
function removeFieldFromGroup(data, fieldId) {
  for (const group of data.fieldGroups || []) group.fields = group.fields.filter(id => id !== fieldId);
  if (data.fieldGroups) data.fieldGroups = data.fieldGroups.filter(group => group.fields.length);
}
function gridFields(data, view) { return orderedFields(data, view).filter(field => field.id === primaryField(data).id || !(view.hiddenFields || []).includes(field.id)); }
function columnWidth(view, field) { return Math.max(72, Number(view.columnWidths?.[field.id] || field.width) || 150); }
function fieldById(data, id) { return data.fields.find(field => field.id === id); }
function optionById(field, id) { return field?.options?.find(option => option.id === id); }
function formatNumber(value, precision, thousands = false) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  if (thousands) {
    return num.toLocaleString('en-US', precision == null ? {} : { minimumFractionDigits: precision, maximumFractionDigits: precision });
  }
  return precision == null ? String(num) : num.toFixed(precision);
}
function displayValue(field, value) {
  if (field.type === 'attachment') return attachmentValues(value).map(item => item.name).join('、');
  if (field.type === 'singleSelect') return String(optionById(field, value)?.name ?? (value ?? ''));
  if (field.type === 'multiSelect') return (Array.isArray(value) ? value : []).map(id => optionById(field, id)?.name || id).filter(Boolean).join('、');
  if (field.type === 'checkbox') return value ? '是' : '否';
  if (field.type === 'link') return (Array.isArray(value) ? value : []).map(item => typeof item === 'object' ? item.id : item).join('、');
  if (field.type === 'url') {
    const { url, text } = urlParts(value);
    return text || url || '';
  }
  if (field.type === 'currency') {
    if (value === '' || value == null || !Number.isFinite(Number(value))) return '';
    const precision = field.precision == null ? 2 : Number(field.precision);
    return `${currencySymbol(field.currency)}${formatNumber(value, precision, true)}`;
  }
  if (field.type === 'progress') {
    if (value === '' || value == null || !Number.isFinite(Number(value))) return '';
    const precision = field.precision == null ? 0 : Number(field.precision);
    const text = formatNumber(value, precision, false);
    return field.progressFormat === 'number' ? text : `${text}%`;
  }
  if (field.type === 'rating') {
    if (value === '' || value == null || !Number.isFinite(Number(value))) return '';
    return String(value);
  }
  if (isDateField(field)) {
    const timezone = field.timezone || 'Asia/Shanghai';
    const raw = dayString(value, timezone);
    if (!raw) return '';
    const [y, m, d] = raw.split('-');
    const fmt = field.dateFormat || 'dash';
    let date = raw;
    if (fmt === 'slash' || fmt.startsWith('slash-')) date = `${y}/${m}/${d}`;
    else if (fmt === 'md') date = `${m}-${d}`;
    else if (fmt === 'mdy') date = `${m}/${d}/${y}`;
    else if (fmt === 'dmy') date = `${d}/${m}/${y}`;
    const wantsTime = fmt.includes('-hm') || (isSystemTimeField(field) && !!field.timeFormat);
    if (!wantsTime) return date;
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return date;
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, hour: '2-digit', minute: '2-digit',
      second: field.timeFormat === 'seconds' ? '2-digit' : undefined, hourCycle: 'h23',
    }).format(parsed);
    return fmt.endsWith('-tz') ? `${date} ${time} (GMT+8)` : `${date} ${time}`;
  }
  if (field.type === 'number' && value !== '' && value != null && Number.isFinite(Number(value))) {
    const fmt = field.numberFormat || 'plain';
    const isPercent = fmt === 'percent' || fmt === 'percentDecimal';
    const number = Number(value) * (isPercent ? 100 : 1);
    const thousands = fmt === 'thousands' || fmt === 'thousandsDecimal';
    const precision = fmt === 'integer' || fmt === 'thousands' ? 0 : field.precision;
    return formatNumber(number, precision, thousands) + (isPercent ? '%' : '');
  }
  return String(value ?? '');
}
function compareValues(field, a, b, direction = 'asc', textOrder) {
  const av = a.values[field.id], bv = b.values[field.id];
  const universalId = universalOptionIdFor(field);
  const aUniversal = !!universalId && Array.isArray(av) && av.includes(universalId);
  const bUniversal = !!universalId && Array.isArray(bv) && bv.includes(universalId);
  let result = 0;
  // Universal placement belongs only to this field's explicit sorting rule.
  if (aUniversal !== bUniversal) result = aUniversal ? -1 : 1;
  else if (isNumericField(field)) result = (Number(av) || 0) - (Number(bv) || 0);
  else if (isDateField(field)) result = (Date.parse(av) || 0) - (Date.parse(bv) || 0);
  else if (field.type === 'singleSelect') result = (field.options.findIndex(option => option.id === av) + 1 || 999) - (field.options.findIndex(option => option.id === bv) + 1 || 999);
  else {
    const left = displayValue(field, av), right = displayValue(field, bv);
    result = field.type === 'text' && textOrder === 'codepoint'
      ? (left === right ? 0 : left < right ? -1 : 1)
      : left.localeCompare(right, 'zh-CN', { numeric: true });
  }
  return direction === 'desc' ? -result : result;
}
function isCellEmpty(field, value) {
  if (value === '' || value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (field.type === 'checkbox') return !value;
  if (field.type === 'url') { const { url, text } = urlParts(value); return !url && !text; }
  return false;
}
function summaryOptionsFor(field) {
  return isNumericField(field) ? [...SUMMARY_OPTIONS, ...NUMERIC_SUMMARY_OPTIONS] : SUMMARY_OPTIONS;
}
function computeSummary(field, rows, type) {
  if (!type || type === 'none') return '';
  const total = rows.length;
  if (type === 'count') return `总计 ${total}`;
  let filled = 0;
  const nums = [];
  for (const row of rows) {
    const val = row.values[field.id];
    if (!isCellEmpty(field, val)) {
      filled++;
      if (isNumericField(field) && Number.isFinite(Number(val))) nums.push(Number(val));
    }
  }
  if (type === 'filled') return `已填 ${filled}`;
  if (type === 'empty') return `未填 ${total - filled}`;
  if (type === 'percentFilled') return total ? `已填 ${Math.round((filled / total) * 100)}%` : '0%';
  if (type === 'percentEmpty') return total ? `未填 ${Math.round(((total - filled) / total) * 100)}%` : '0%';
  if (!nums.length) return '';
  const fmt = val => displayValue(field, val);
  if (type === 'sum') return `求和 ${fmt(nums.reduce((a, b) => a + b, 0))}`;
  if (type === 'avg') return `均值 ${fmt(Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)))}`;
  if (type === 'max') return `最大 ${fmt(Math.max(...nums))}`;
  if (type === 'min') return `最小 ${fmt(Math.min(...nums))}`;
  return '';
}
function filtersForView(view) { return view.filters?.length ? view.filters : view.filter ? [view.filter] : []; }
function isPrimaryView(data, view) { return !!data?.views?.length && view?.id === data.views[0].id; }
function globalRules(data, view, primaryView, extract) {
  if (!data?.views?.length || isPrimaryView(data, view)) return [];
  return extract(primaryView || data.views[0]).filter(rule => rule && rule.global === true);
}
function mergeFieldRules(own, global) {
  if (!global.length) return own;
  const seen = new Set(own.map(item => item.field));
  return [...own, ...global.filter(item => item.field && !seen.has(item.field))];
}
function globalFiltersForView(data, view, primaryView = null) {
  return globalRules(data, view, primaryView, filtersForView);
}
function sortsForView(view) { return view.sorts || (view.sort ? [view.sort] : []); }
function globalSortsForView(data, view, primaryView = null) {
  return globalRules(data, view, primaryView, sortsForView);
}
function effectiveSortsForView(data, view, primaryView = null) {
  return mergeFieldRules(sortsForView(view), globalSortsForView(data, view, primaryView));
}
function groupsForView(view) { return view.groups || (view.groupBy ? [{ field: view.groupBy, direction: 'asc' }] : []); }
function globalGroupsForView(data, view, primaryView = null) {
  return globalRules(data, view, primaryView, groupsForView);
}
function effectiveGroupsForView(data, view, primaryView = null) {
  return mergeFieldRules(groupsForView(view), globalGroupsForView(data, view, primaryView));
}
function kanbanGroupRule(doc, view, primaryView = null) {
  const groups = effectiveGroupsForView(doc, view, primaryView);
  const active = groups.find(item => fieldById(doc, item.field));
  if (active) {
    return { field: fieldById(doc, active.field), direction: active.direction === 'desc' ? 'desc' : 'asc' };
  }
  const fallback = fieldById(doc, view?.groupBy)
    || doc.fields.find(item => item.id === 'status')
    || doc.fields.find(item => item.type === 'singleSelect' || item.type === 'multiSelect')
    || doc.fields[0]
    || null;
  return { field: fallback, direction: 'asc' };
}
function globalColorRulesForView(data, view, primaryView = null) {
  return globalRules(data, view, primaryView, source => source.colorRules || []);
}
function effectiveColorRulesForView(data, view, primaryView = null) {
  return [...(view.colorRules || []), ...globalColorRulesForView(data, view, primaryView)];
}
function inheritedRowHeightForView(data, view, primaryView = null) {
  if (!data?.views?.length || isPrimaryView(data, view) || view.rowHeight) return null;
  const primary = primaryView || data.views[0];
  return primary?.globalRowHeight ? (primary.rowHeight || 'low') : null;
}
function effectiveRowHeightForView(data, view, primaryView = null) {
  return view?.rowHeight || inheritedRowHeightForView(data, view, primaryView) || 'low';
}
function parentIdFor(row, view) {
  if (!Object.hasOwn(view, 'parentFieldId')) return row.parentId || null;
  if (!view.parentFieldId) return null;
  const value = row.values[view.parentFieldId];
  return Array.isArray(value) ? (typeof value[0] === 'object' ? value[0]?.id : value[0]) || null : value || null;
}
function orderedRows(data, view, primaryView = null) {
  const rows = data.rows.slice(), sorts = effectiveSortsForView(data, view, primaryView).filter(sort => fieldById(data, sort.field));
  if (sorts.length) {
    const rowIndex = new Map(data.rows.map((row, index) => [row.id, index]));
    const dateTieSort = [...sorts].reverse().find(sort => isDateField(fieldById(data, sort.field)));
    rows.sort((a, b) => {
      for (const sort of sorts) {
        const result = compareValues(fieldById(data, sort.field), a, b, sort.direction, sort.textOrder);
        if (result) return result;
      }
      if (dateTieSort) {
        const ai = rowIndex.get(a.id) ?? 0, bi = rowIndex.get(b.id) ?? 0;
        return dateTieSort.direction === 'desc' ? bi - ai : ai - bi;
      }
      return 0;
    });
  } else if (view.rowOrder) {
    const positions = new Map(view.rowOrder.map((id, index) => [id, index]));
    rows.sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));
  }
  return rows;
}
function visibleRows(data, view, primaryView = null) {
  const query = (view.search || '').trim().toLowerCase(), filters = filtersForView(view), globalFilters = globalFiltersForView(data, view, primaryView);
  const rows = orderedRows(data, view, primaryView);
  const matched = rows.filter(row => (!globalFilters.length || matchesConditions(row, data, globalFilters, 'and')) && matchesConditions(row, data, filters, view.filterLogic || 'and') && (!query || data.fields.some(field => displayValue(field, row.values[field.id]).toLowerCase().includes(query))));
  const ids = new Set(matched.map(row => row.id)), byId = new Map(rows.map(row => [row.id, row]));
  for (const row of matched) {
    const visited = new Set([row.id]);
    let parent = parentIdFor(row, view);
    while (parent && byId.has(parent) && !visited.has(parent)) {
      ids.add(parent); visited.add(parent); parent = parentIdFor(byId.get(parent), view);
    }
  }
  return rows.filter(row => ids.has(row.id));
}
function groupRows(data, rows, fieldId) {
  const field = fieldById(data, fieldId);
  if (!field) return [{ id: '', label: '全部记录', rows }];
  const groups = new Map();
  for (const row of rows) {
    const raw = isSystemTimeField(field) || field.type === 'url' ? displayValue(field, row.values[field.id]) : row.values[field.id];
    const values = Array.isArray(raw) ? raw.length ? raw : [''] : [raw ?? ''];
    for (const value of values) {
      const option = optionById(field, value), id = String(option?.id ?? value ?? '');
      if (!groups.has(id)) groups.set(id, { id, label: String(option?.name ?? (value === '' || value == null ? '未填写' : value)), option, rows: [] });
      groups.get(id).rows.push(row);
    }
  }
  const ordered = [];
  for (const option of field.options || []) if (groups.has(option.id)) { ordered.push(groups.get(option.id)); groups.delete(option.id); }
  return [...ordered, ...groups.values()];
}
function createDemoDocument() {
  const fields = [
    { id: 'title', name: '任务名称', type: 'text', width: 250, options: [] },
    { id: 'category', name: '分类', type: 'singleSelect', width: 120, options: [{ id: 'design', name: '设计', color: 'blue' }, { id: 'dev', name: '开发', color: 'orange' }, { id: 'docs', name: '文档', color: 'green' }, { id: 'review', name: '评审', color: 'purple' }] },
    { id: 'status', name: '状态', type: 'singleSelect', width: 130, options: [{ id: 'todo', name: '未开始', color: 'gray' }, { id: 'doing', name: '进行中', color: 'blue' }, { id: 'done', name: '已完成', color: 'green' }] },
    { id: 'tags', name: '标签', type: 'multiSelect', width: 180, options: [{ id: 'priority', name: '高优', color: 'red' }, { id: 'weekly', name: '本周', color: 'blue' }, { id: 'blocked', name: '待确认', color: 'orange' }] },
    { id: 'date', name: '计划日期', type: 'date', width: 140, options: [] },
    { id: 'minutes', name: '耗时（分钟）', type: 'number', width: 130, options: [] },
    { id: 'progress', name: '完成度（%）', type: 'number', width: 120, options: [] },
    { id: 'done', name: '完成', type: 'checkbox', width: 80, options: [] },
    { id: 'notes', name: '备注', type: 'text', width: 220, options: [] },
  ];
  const rows = [
    ['梳理工作台信息架构', 'design', 'doing', ['priority'], '2026-12-01', 45, 80, false, '确认导航层级与入口'],
    ['整理项目里程碑计划', 'docs', 'todo', ['weekly'], '2026-12-02', 30, 0, false, '同步各阶段交付时间'],
    ['实现表格列宽持久化', 'dev', 'doing', ['priority', 'weekly'], '2026-12-01', 60, 75, false, '验证拖拽后的保存逻辑'],
    ['完成版本发布说明初稿', 'docs', 'done', ['weekly'], '2026-11-30', 40, 100, true, '已校验示例与截图路径'],
    ['跨设备主题对比走查', 'review', 'doing', ['blocked'], '2026-12-03', 35, 60, false, '检查深浅色对比度'],
    ['补充快捷键使用指南', 'docs', 'todo', ['weekly'], '2026-12-04', 25, 0, false, '覆盖常用编辑操作'],
    ['优化筛选与排序性能', 'dev', 'todo', ['priority'], '2026-12-05', 50, 0, false, '测试千行数据渲染帧率'],
    ['核对开源许可与元数据', 'review', 'done', ['weekly'], '2026-11-29', 30, 100, true, '已完成基础检查'],
  ].map(([title, category, status, tags, date, minutes, progress, done, notes], index) => ({ id: `row_${index + 1}`, values: { title, category, status, tags, date, minutes, progress, done, notes } }));
  return { version: 1, name: '任务管理（示例）', fields, rows, views: [{ id: 'grid', name: '全部任务', type: 'grid', groupBy: 'category', filter: null, sort: { field: 'date', direction: 'asc' }, search: '' }, { id: 'board', name: '按状态看板', type: 'kanban', groupBy: 'status', filter: null, sort: { field: 'date', direction: 'asc' }, search: '' }], activeViewId: 'grid' };
}
function isHexColor(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim());
}
function isDarkHexColor(hex) {
  if (!isHexColor(hex)) return false;
  const raw = hex.trim().slice(1);
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 150;
}
function universalOptionIdFor(field) {
  if (!field || field.type !== 'multiSelect' || !field.universalOptionId) return null;
  return field.options?.some(option => option.id === field.universalOptionId) ? field.universalOptionId : null;
}
function isUniversalOption(field, optionOrId) {
  const univ = universalOptionIdFor(field);
  if (!univ) return false;
  const id = typeof optionOrId === 'object' ? optionOrId?.id : optionOrId;
  return id === univ;
}
function toggleMultiSelectValue(field, currentValues, optionId, checked) {
  const current = Array.isArray(currentValues) ? currentValues.slice() : [];
  const univ = universalOptionIdFor(field);
  if (!checked) return current.filter(id => id !== optionId);
  if (univ && optionId === univ) return [univ];
  const next = univ ? current.filter(id => id !== univ) : current;
  return next.includes(optionId) ? next : [...next, optionId];
}
function applyOptionTagStyle(el, color, { isUniversal = false } = {}) {
  if (isHexColor(color)) {
    const hex = color.trim();
    el.classList.add('fe-base-tag-custom');
    el.style.backgroundColor = hex;
    el.style.color = isDarkHexColor(hex) ? '#ffffff' : '#1f2329';
  } else {
    el.classList.add(`fe-base-tag-${color || 'gray'}`);
  }
  if (isUniversal) {
    el.classList.add('is-universal');
    const doc = el.ownerDocument;
    if (doc && typeof doc.createElementNS === 'function' && !el.querySelector('.fe-base-universal-crown')) {
      const badge = doc.createElement('span');
      badge.className = 'fe-base-universal-crown';
      badge.setAttribute('aria-hidden', 'true');
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('width', '10');
      svg.setAttribute('height', '10');
      const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('stroke', 'var(--background-primary)');
      path.setAttribute('stroke-width', '2');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('paint-order', 'stroke');
      path.setAttribute('d', 'M2.2 12.2h11.6l.9-6.6-3.4 2.7L8 3.2 4.7 8.3 1.3 5.6z');
      svg.appendChild(path);
      badge.appendChild(svg);
      el.appendChild(badge);
    }
  }
  return el;
}
module.exports = {
  orderedFields, sortsForView, groupsForView, parentIdFor, orderedRows, compareValues, primaryField,
  removeFieldFromGroup, gridFields, columnWidth, FIELD_TYPES, FIELD_TYPE_GROUPS, TYPE_ICONS,
  CURRENCIES, THEME_PALETTE, RATING_ICONS, PROGRESS_COLORS, DATE_FORMATS, SUMMARY_OPTIONS, NUMERIC_SUMMARY_OPTIONS,
  currencySymbol, ratingRange, urlParts, progressPercent, summaryOptionsFor, computeSummary,
  uid, emptyValue, createField, createRow, createView, createEmptyDocument, createEmptyBase,
  createBaseFromTables, duplicateTableDocument, normalizeBaseDocument, activeTable, createDemoDocument,
  normalizeDocument, fieldById, optionById, displayValue, filtersForView, isPrimaryView, globalFiltersForView,
  globalSortsForView, effectiveSortsForView, globalGroupsForView, effectiveGroupsForView, kanbanGroupRule,
  globalColorRulesForView, effectiveColorRulesForView, inheritedRowHeightForView, effectiveRowHeightForView,
  visibleRows, groupRows, isHexColor, isDarkHexColor, applyOptionTagStyle,
  universalOptionIdFor, isUniversalOption, toggleMultiSelectValue,
};
