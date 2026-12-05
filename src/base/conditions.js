const { MODIFIED_TIME, CREATED_TIME, isSystemTimeField } = require('./modified-time');
const EMPTY_OPERATORS = new Set(['empty', 'notEmpty']);
const COMPARISONS = [['is', '等于'], ['isNot', '不等于'], ['gt', '大于'], ['gte', '大于或等于'], ['lt', '小于'], ['lte', '小于或等于']];
const RELATIVE_DATES = [['today', '今天'], ['yesterday', '昨天'], ['tomorrow', '明天'], ['thisWeek', '本周'], ['lastWeek', '上周'], ['thisMonth', '本月'], ['lastMonth', '上月'], ['last7Days', '过去 7 天'], ['next7Days', '未来 7 天']];
const FILL_COLORS = [
  ['blue', '克莱因蓝', '#D6DEF1', 'color-mix(in srgb, #002FA7 26%, #202124)'],
  ['red', '朱砂红', '#F6E0DF', 'color-mix(in srgb, #C83E37 26%, #202124)'],
  ['orange', '落日橙', '#F9E7DC', 'color-mix(in srgb, #D96B27 26%, #202124)'],
  ['yellow', '赭石黄', '#F6EDD9', 'color-mix(in srgb, #C89214 26%, #202124)'],
  ['green', '松石绿', '#D9E7E5', 'color-mix(in srgb, #146C5E 26%, #202124)'],
  ['purple', '鸢尾紫', '#E5E0F6', 'color-mix(in srgb, #5B3CC4 26%, #202124)'],
  ['gray', '石墨灰', '#E2E4E6', 'color-mix(in srgb, #4B5563 26%, #202124)'],
];
function isDateField(field) { return field?.type === 'date' || isSystemTimeField(field); }
function isNumericField(field) { return ['number', 'currency', 'progress', 'rating'].includes(field?.type); }
function operatorsFor(field) {
  const empty = [['empty', '为空'], ['notEmpty', '不为空']];
  if (isNumericField(field)) return [...COMPARISONS, ...empty];
  if (isDateField(field)) return [...COMPARISONS.map(([id, label]) => [id, ({ gt: '晚于', gte: '不早于', lt: '早于', lte: '不晚于' })[id] || label]), ...empty];
  if (field?.type === 'singleSelect' || field?.type === 'multiSelect' || field?.type === 'link') return [['any', '包含任一'], ['all', '包含全部'], ['none', '不包含'], ['is', '等于'], ['isNot', '不等于'], ...empty];
  if (field?.type === 'checkbox') return [['is', '等于'], ['isNot', '不等于']];
  return [['contains', '包含'], ['notContains', '不包含'], ...COMPARISONS.slice(0, 2), ...empty];
}
function conditionReady(condition) {
  return !!condition?.field && (EMPTY_OPERATORS.has(condition.operator) || condition.value !== '' && condition.value !== null && condition.value !== undefined && (!Array.isArray(condition.value) || condition.value.length > 0));
}
function dayString(value, timezone) {
  if (value === '' || value == null) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}
function dateRange(value, now, timezone) {
  const today = dayString(now, timezone), day = Date.parse(today), days = 86400000;
  const start = new Date(day), week = day - ((start.getUTCDay() + 6) % 7) * days;
  const month = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1);
  const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
  const ranges = {
    today: [day, day], yesterday: [day - days, day - days], tomorrow: [day + days, day + days],
    thisWeek: [week, week + 6 * days], lastWeek: [week - 7 * days, week - days],
    thisMonth: [month, nextMonth - days], lastMonth: [Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1), month - days],
    last7Days: [day - 6 * days, day], next7Days: [day, day + 6 * days],
  };
  return ranges[value] || [Date.parse(value), Date.parse(value)];
}
function optionIds(field, value) {
  return (Array.isArray(value) ? value : [value]).map(item => {
    if (item && typeof item === 'object') return item.id;
    const option = field.options?.find(option => option.id === item) || field.options?.find(option => option.name === item);
    return option?.id || item;
  });
}
function matchesCondition(row, data, condition, now = new Date()) {
  if (!conditionReady(condition)) return true;
  const field = data.fields.find(field => field.id === condition.field);
  if (!field) return false;
  const value = row.values[field.id], expected = condition.value, op = condition.operator || 'contains';
  const rawUrl = field.type === 'attachment'
    ? (Array.isArray(value) ? value.map(item => item.name).join('、') : '')
    : field.type === 'url' && value && typeof value === 'object' ? (value.text || value.url || '') : value;
  const empty = rawUrl == null || rawUrl === '' || Array.isArray(rawUrl) && !rawUrl.length;
  if (op === 'empty') return empty;
  if (op === 'notEmpty') return !empty;
  if (empty) return op === 'isNot' || op === 'none' || op === 'notContains';
  if (['singleSelect', 'multiSelect', 'link'].includes(field.type)) {
    const actual = optionIds(field, value), wanted = optionIds(field, expected);
    const any = wanted.some(id => actual.includes(id)), all = wanted.every(id => actual.includes(id));
    const univ = field.type === 'multiSelect' && field.universalOptionId && field.options?.some(o => o.id === field.universalOptionId) ? field.universalOptionId : null;
    const hasUniv = !!univ && actual.includes(univ);
    const wildcardHit = hasUniv && wanted.length > 0 && !wanted.includes(univ);
    if (op === 'is' || op === 'isNot') {
      const equal = all && actual.length === wanted.length;
      return op === 'is' ? (equal || wildcardHit) : !equal;
    }
    if (op === 'all') return all || wildcardHit;
    return op === 'none' ? !any : (any || wildcardHit);
  }
  if (field.type === 'checkbox') return op === 'isNot' ? !!value !== (expected === true || expected === 'true') : !!value === (expected === true || expected === 'true');
  const isDate = isDateField(field);
  if (isNumericField(field) || isDate) {
    const timezone = (isSystemTimeField(field) ? field.timezone : undefined) || data.timezone || 'Asia/Shanghai';
    const a = isDate ? Date.parse(dayString(value, timezone)) : Number(value);
    const [lower, upper] = isDate ? dateRange(expected, now, timezone) : [Number(expected), Number(expected)];
    if (![a, lower, upper].every(Number.isFinite)) return false;
    if (op === 'gt') return a > upper;
    if (op === 'gte') return a >= lower;
    if (op === 'lt') return a < lower;
    if (op === 'lte') return a <= upper;
    return op === 'isNot' ? a < lower || a > upper : a >= lower && a <= upper;
  }
  const a = String(rawUrl).toLowerCase(), b = String(expected).toLowerCase();
  if (op === 'is') return a === b;
  if (op === 'isNot') return a !== b;
  return op === 'notContains' ? !a.includes(b) : a.includes(b);
}
function matchesConditions(row, data, conditions, logic = 'and', now) {
  const ready = condition => condition.conditions ? condition.conditions.some(ready) : conditionReady(condition);
  const active = conditions.filter(ready);
  if (!active.length) return true;
  const results = active.map(condition => condition.conditions ? matchesConditions(row, data, condition.conditions, condition.logic, now) : matchesCondition(row, data, condition, now));
  return logic === 'or' ? results.some(Boolean) : results.every(Boolean);
}
function cellFill(row, field, data, view, extraRules = []) {
  const rules = extraRules.length ? [...(view.colorRules || []), ...extraRules] : (view.colorRules || []);
  for (const rule of rules) {
    if (rule.target !== 'column' && (!conditionReady(rule) || !matchesCondition(row, data, rule))) continue;
    if (rule.target !== 'row' && (!field || rule.field !== field.id)) continue;
    const color = FILL_COLORS.find(color => color[0] === rule.color) || (/^#[0-9a-f]{6}$/i.test(rule.color || '') ? [rule.color, '自定义', rule.color, `color-mix(in srgb, ${rule.color} 25%, #202124)`] : null);
    if (color) return { color, bold: !!field && !!rule.bold && !['singleSelect', 'multiSelect', 'checkbox', 'link'].includes(field.type) };
  }
  return null;
}
module.exports = { isDateField, isNumericField, operatorsFor, conditionReady, matchesCondition, matchesConditions, dayString, dateRange, RELATIVE_DATES, FILL_COLORS, cellFill };
