const { isDeepStrictEqual } = require('node:util');

const MODIFIED_TIME = 'modifiedTime';
const CREATED_TIME = 'createdTime';

function isSystemTimeField(field) {
  return field?.type === MODIFIED_TIME || field?.type === CREATED_TIME;
}

function modifiedTimeValue(value) {
  if (value === '' || value == null) return '';
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return value;
  if (typeof value === 'number' && Number.isFinite(new Date(value).getTime())) return new Date(value).toISOString();
  throw new Error('系统时间包含无效日期。');
}

function updateModifiedTimes(before, after, now = new Date()) {
  const tables = after?.tables ?? [after];
  if (!tables.some(table => table?.fields?.some(isSystemTimeField))) return;
  const previous = typeof before === 'string' ? JSON.parse(before) : before;
  const beforeTables = new Map((previous?.tables ?? [previous]).filter(Boolean).map(table => [table.id, table]));
  let time;
  for (const table of tables) {
    const old = beforeTables.get(table.id);
    const modifiedFields = table.fields.filter(field => field.type === MODIFIED_TIME);
    const createdFields = table.fields.filter(field => field.type === CREATED_TIME);
    if (!old || (!modifiedFields.length && !createdFields.length)) continue;
    const beforeFields = new Map(old.fields.map(field => [field.id, field]));
    const dataFields = table.fields.filter(field =>
      !isSystemTimeField(field) && beforeFields.get(field.id)?.type === field.type);
    const beforeRows = new Map(old.rows.map(row => [row.id, row]));
    for (const row of table.rows) {
      const previousRow = beforeRows.get(row.id);
      const changed = !previousRow || (row.parentId ?? null) !== (previousRow.parentId ?? null)
        || dataFields.some(field => !isDeepStrictEqual(row.values[field.id], previousRow.values[field.id]));

      for (const field of modifiedFields) {
        if (changed) {
          time ??= now.toISOString();
          row.values[field.id] = time;
        } else if (beforeFields.get(field.id)?.type === MODIFIED_TIME) {
          if (Object.hasOwn(previousRow.values, field.id)) row.values[field.id] = previousRow.values[field.id];
          else delete row.values[field.id];
        }
      }
      for (const field of createdFields) {
        if (!previousRow) {
          if (!row.values[field.id]) {
            time ??= now.toISOString();
            row.values[field.id] = time;
          }
        } else if (beforeFields.get(field.id)?.type === CREATED_TIME) {
          if (Object.hasOwn(previousRow.values, field.id)) row.values[field.id] = previousRow.values[field.id];
          else delete row.values[field.id];
        }
      }
    }
  }
}

module.exports = { MODIFIED_TIME, CREATED_TIME, isSystemTimeField, modifiedTimeValue, updateModifiedTimes };
