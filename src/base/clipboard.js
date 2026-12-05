const { isSystemTimeField } = require('./modified-time');
const { displayValue, emptyValue, ratingRange } = require('./model');

function encodeCells(rows) {
  return rows.map(row => row.map(value => {
    const text = String(value ?? '');
    return /[\t\r\n"]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }).join('\t')).join('\n');
}

function decodeCells(text) {
  const rows = [], row = [];
  let value = '', quoted = false;
  text = text.replace(/\r\n/g, '\n');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { value += '"'; index++; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"' && !value) quoted = true;
    else if (char === '\t' || char === '\n') {
      row.push(value); value = '';
      if (char === '\n') { rows.push(row.splice(0)); }
    } else value += char;
  }
  if (quoted) throw new Error('粘贴内容的引号未闭合。');
  if (value || row.length || !rows.length || !text.endsWith('\n')) { row.push(value); rows.push(row); }
  const width = Math.max(...rows.map(item => item.length));
  return rows.map(item => Array.from({ length: width }, (_, index) => item[index] ?? ''));
}

function parseCell(field, text) {
  if (isSystemTimeField(field)) throw new Error(`“${field.name}”由系统自动填写。`);
  if (text === '') return emptyValue(field);
  if (field.type === 'attachment') throw new Error('请通过添加附件、拖入文件或粘贴截图添加文件。');
  if (field.type === 'number' || field.type === 'currency' || field.type === 'progress') {
    const cleaned = String(text).trim().replace(/[,，\s]/g, '').replace(/^(CNY|USD|EUR|GBP|AED|AUD|BRL|CAD|CHF|HKD|INR|IDR|JPY|KRW|MOP\$|MXN|MYR|PHP|PLN|RUB|SGD|THB|TRY|TWD|VND|NT\$|R\$|RM|Rp|dh|zł|[¥$€£₹₩₱₽฿₺₫])+/i, '').replace(/%$/, '');
    const value = Number(cleaned);
    if (!Number.isFinite(value)) throw new Error(`“${field.name}”需要有效数字。`);
    return value;
  }
  if (field.type === 'rating') {
    const value = Number(String(text).trim());
    const [min, max] = ratingRange(field);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`“${field.name}”需要 ${min}～${max} 的整数评分。`);
    return value;
  }
  if (field.type === 'url') {
    return String(text).trim();
  }
  if (field.type === 'checkbox') {
    if (/^(true|1|是|✓)$/i.test(text)) return true;
    if (/^(false|0|否)$/i.test(text)) return false;
    throw new Error(`“${field.name}”需要是或否。`);
  }
  if (field.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text) throw new Error(`“${field.name}”需要 YYYY-MM-DD 日期。`);
    return text;
  }
  if (field.type === 'singleSelect' || field.type === 'multiSelect') {
    const names = field.type === 'singleSelect' ? [text] : text.split(/[，,、]/).map(name => name.trim()).filter(Boolean);
    const ids = names.map(name => {
      const options = field.options.filter(option => option.name === name);
      if (options.length !== 1) throw new Error(`“${field.name}”的选项“${name}”不存在或重名，请在选项菜单中选择。`);
      return options[0].id;
    });
    return field.type === 'singleSelect' ? ids[0] : [...new Set(ids)];
  }
  if (field.type !== 'text') throw new Error(`暂不能粘贴到“${field.name}”字段。`);
  return text;
}

function copyCells(rows, fields) {
  return encodeCells(rows.map(row => fields.map(field => displayValue(field, row.values[field.id]))));
}
module.exports = { encodeCells, decodeCells, parseCell, copyCells };
