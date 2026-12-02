const { normalizeBaseDocument, normalizeDocument, createBaseFromTables } = require('./model');

function migrateLegacyDocument(source) {
  const value = JSON.parse(source);
  const root = Array.isArray(value.tables)
    ? normalizeBaseDocument(value)
    : createBaseFromTables(value.name, [normalizeDocument(value)]);
  const unresolved = [];
  for (const table of root.tables) {
    for (const field of table.fields) {
      if (!['singleSelect', 'multiSelect'].includes(field.type)) continue;
      const convert = (value, location) => {
        if (value === '' || value == null) return value;
        if (field.options.some(option => option.id === value)) return value;
        const matches = field.options.filter(option => option.name === value);
        if (matches.length === 1) return matches[0].id;
        unresolved.push({ table: table.name, field: field.name, location, value });
        return value;
      };
      const normalize = (value, location) => {
        if (field.type === 'multiSelect' && Array.isArray(value)) {
          return value.map(item => convert(item, location));
        }
        if (field.type === 'singleSelect' && Array.isArray(value) && value.length === 1) {
          const item = convert(value[0], location);
          return field.options.some(option => option.id === item) ? item : value;
        }
        if (field.type === 'singleSelect' && !Array.isArray(value)) return convert(value, location);
        if (value != null) unresolved.push({ table: table.name, field: field.name, location, value });
        return value;
      };
      if (Object.hasOwn(field, 'defaultValue')) field.defaultValue = normalize(field.defaultValue, '默认值');
      for (const row of table.rows) {
        if (Object.hasOwn(row.values, field.id)) row.values[field.id] = normalize(row.values[field.id], row.id);
      }
    }
  }
  return { root, unresolved };
}

module.exports = { migrateLegacyDocument };
