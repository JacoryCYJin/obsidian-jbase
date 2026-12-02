const { dayString } = require('./conditions');
const { MODIFIED_TIME, modifiedTimeValue } = require('./modified-time');

const COLORS = { Lime: 'green', Green: 'green', Yellow: 'yellow', Wathet: 'blue', Turquoise: 'blue', Blue: 'blue', Red: 'red', Orange: 'orange', Purple: 'purple', Gray: 'gray' };
function envelope(value, key) {
  const data = value?.data || value;
  if (value?.ok === false) throw new Error(value.error?.message || '飞书读取失败。');
  return data?.[key] || data || [];
}
function unique(values, label) {
  const set = new Set(values);
  if (set.size !== values.length) throw new Error(`${label}存在重复 ID，无法安全迁移。`);
}
function optionColor(option) { return COLORS[option.hue] || 'gray'; }
function convertField(field) {
  const isModifiedTime = field.type === 'updated_at' || field.type === 1002 || field.ui_type === 'ModifiedTime';
  const type = isModifiedTime ? MODIFIED_TIME : field.type === 'select' ? field.multiple ? 'multiSelect' : 'singleSelect' : field.type === 'datetime' ? 'date' : ['text', 'number', 'checkbox', 'link'].includes(field.type) ? field.type : 'text';
  const options = field.options || [];
  const names = options.map(option => option.name), ambiguous = new Set(names).size !== names.length;
  return {
    id: field.id || field.field_id, name: field.name || field.field_name, type,
    ...(ambiguous ? { ambiguousOptions: true } : {}),
    width: type === 'text' ? 220 : 160,
    ...(isModifiedTime ? {
      dateFormat: field.date_formatter?.includes('-') ? 'dash' : 'slash',
      timeFormat: field.date_formatter?.includes('ss') ? 'seconds' : field.date_formatter?.includes('mm') ? 'minutes' : '',
    } : {}),
    options: options.map((option, index) => ({ id: `option_${field.id || field.field_id}_${index + 1}`, name: option.name, color: optionColor(option) })),
    ...(isModifiedTime || field.default_value == null ? {} : { defaultValue: field.default_value }),
  };
}
function convertValue(field, value, timezone) {
  const source = field;
  if (value == null || value === '') return field.type === 'multiSelect' || field.type === 'link' ? [] : '';
  if (field.type === 'singleSelect' || field.type === 'multiSelect') {
    const values = Array.isArray(value) ? value : [value];
    const ids = values.map(item => {
      const name = typeof item === 'object' ? item.name || item.text || item.id : item;
      const matches = source.options.filter(option => option.name === name || option.id === name);
      if (!matches.length) throw new Error(`字段“${field.name}”包含未定义选项“${name}”。`);
      if (matches.length > 1) return name;
      return matches[0].id;
    });
    return field.type === 'singleSelect' ? ids[0] || '' : ids;
  }
  if (field.type === 'number') { const number = Number(value); if (!Number.isFinite(number)) throw new Error(`字段“${field.name}”包含无效数字。`); return number; }
  if (field.type === 'checkbox') return value === true || value === 'true' || value === 1;
  if (field.type === MODIFIED_TIME) return modifiedTimeValue(value);
  if (field.type === 'date') {
    const result = dayString(value, timezone || 'Asia/Shanghai');
    if (!result) throw new Error(`字段“${field.name}”包含无效日期。`);
    return result;
  }
  if (field.type === 'link') return (Array.isArray(value) ? value : [value]).map(item => typeof item === 'object' ? item.id : item).filter(Boolean);
  if (typeof value === 'object') return (Array.isArray(value) ? value : [value]).map(item => typeof item === 'object' ? item.text || item.name || item.id || '' : String(item)).filter(Boolean).join('\n');
  return String(value);
}
function convertViews(items, warnings) {
  const views = [];
  for (const source of items) {
    const type = source.type === 'grid' ? 'grid' : source.type === 'kanban' ? 'kanban' : null;
    if (!type) { warnings.push(`已跳过暂不支持视图“${source.name}”（${source.type || '未知类型'}）。`); continue; }
    const meta = source._meta || {};
    if (meta.filter) warnings.push(`视图“${source.name}”的筛选配置需要人工复核，未自动转换。`);
    views.push({
      id: source.id || source.view_id, name: source.name || source.view_name || '表格', type,
      groups: (meta.group || []).map(field => ({ field: typeof field === 'string' ? field : field.id, direction: 'asc' })),
      sorts: (meta.sort || []).map(sort => ({ field: typeof sort === 'string' ? sort : sort.field || sort.field_id, direction: sort.desc ? 'desc' : 'asc' })).filter(sort => sort.field),
      filters: [], search: '', rowHeight: 'low',
    });
  }
  if (!views.length) views.push({ id: 'grid', name: '表格', type: 'grid', groups: [], sorts: [], filters: [], search: '', rowHeight: 'low' });
  return views;
}
function convertJDocSnapshot(snapshot, tableName, tableId, primaryFieldId) {
  const records = snapshot.records?.data || snapshot.records || {};
  const fields = envelope(snapshot.fields, 'fields').map(field => {
    const converted = convertField(field);
    if (converted.type === MODIFIED_TIME) converted.timezone = records.timezone || 'Asia/Shanghai';
    return converted;
  });
  const sourceRows = records.data || [];
  const fieldIds = records.field_id_list || fields.map(field => field.id), recordIds = records.record_id_list || [];
  if (fieldIds.length !== fields.length) throw new Error('记录字段与字段清单数量不一致。');
  if (recordIds.length !== sourceRows.length) throw new Error('记录 ID 与记录内容数量不一致。');
  unique(fields.map(field => field.id), '字段'); unique(recordIds, '记录');
  const byId = new Map(fields.map(field => [field.id, field]));
  const rows = sourceRows.map((values, index) => {
    if (!Array.isArray(values) || values.length !== fieldIds.length) throw new Error(`第 ${index + 1} 条记录的字段数量不一致。`);
    const row = { id: recordIds[index], parentId: null, values: {} };
    fieldIds.forEach((id, fieldIndex) => {
      const field = byId.get(id); if (!field) throw new Error(`记录引用了未知字段 ${id}。`);
      row.values[id] = convertValue(field, values[fieldIndex], records.timezone);
    });
    return row;
  });
  const warnings = [], views = convertViews(envelope(snapshot.views, 'views'), warnings);
  for (const field of fields.filter(field => field.ambiguousOptions)) warnings.push(`字段“${field.name}”存在同名选项，记录中的原始名称已保留并标记为待核对，未猜测选项身份。`);
  return { document: { version: 1, id: tableId || tableName, name: tableName || '飞书多维表格', fields, rows, views, activeViewId: views[0].id, primaryFieldId: primaryFieldId || undefined, timezone: records.timezone || 'Asia/Shanghai' }, warnings };
}
module.exports = { convertJDocSnapshot, convertField, convertValue, convertViews };
