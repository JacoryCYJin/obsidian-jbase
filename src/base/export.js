const { Notice, normalizePath } = require('obsidian');
const { gridFields, visibleRows, displayValue } = require('./model');
const { t } = require('./i18n');
const { attachmentValues } = require('./attachment-values');

function exportValue(field, value, markdown = false) {
  if (field.type !== 'attachment') return displayValue(field, value);
  return attachmentValues(value).map(item => markdown
    ? `[${item.name.replace(/[\\[\]]/g, char => '\\' + char)}](<${item.path.split('/').map(encodeURIComponent).join('/')}>)`
    : `${item.name} (${item.path})`).join(markdown ? '\n' : '; ');
}

function exportFields(table, view) {
  if (!table) return [];
  const activeView = view || table.views?.[0];
  return activeView ? gridFields(table, activeView) : (table.fields || []);
}

function exportRows(table, view) {
  if (!table) return [];
  const activeView = view || table.views?.[0];
  return activeView ? visibleRows(table, activeView) : (table.rows || []);
}

function csvCell(value) {
  const str = String(value ?? '');
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/** Serialize a JBase table into UTF-8 BOM RFC 4180 CSV. */
function tableToCsv(table, view = null) {
  const fields = exportFields(table, view);
  const rows = exportRows(table, view);
  const lines = [fields.map(f => csvCell(f.name)).join(',')];
  for (const row of rows) {
    lines.push(fields.map(f => csvCell(exportValue(f, row.values?.[f.id]))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

/** Serialize a JBase table into a GitHub-flavored Markdown pipe table. */
function tableToMarkdown(table, view = null) {
  const fields = exportFields(table, view);
  const rows = exportRows(table, view);
  if (!fields.length) return '';
  const header = `| ${fields.map(f => mdCell(f.name)).join(' | ')} |`;
  const sep = `| ${fields.map(() => '---').join(' | ')} |`;
  const body = rows.map(row => `| ${fields.map(f => mdCell(exportValue(f, row.values?.[f.id], true))).join(' | ')} |`);
  return [header, sep, ...body].join('\n') + '\n';
}

function sanitizeFilename(name) {
  return String(name || 'table').replace(/[\\/:*?"<>|]/g, '_').trim() || 'table';
}

async function exportActiveTable(app, format = 'csv') {
  const leafView = app.workspace?.getMostRecentLeaf?.()?.view;
  const view = leafView?.getViewType?.() === 'jbase' ? leafView : app.workspace?.getLeavesOfType?.('jbase')?.[0]?.view;
  if (!view?.doc) {
    new Notice(t('请先打开一个多维表格视图。', 'Open a JBase table first.'));
    return null;
  }
  const table = view.doc;
  const activeView = view.view || table.views?.[0] || null;
  const ext = format === 'md' ? 'md' : 'csv';
  const content = ext === 'md' ? tableToMarkdown(table, activeView) : tableToCsv(table, activeView);
  const folder = view.file?.parent?.path;
  const prefix = folder && folder !== '/' ? `${folder}/` : '';
  const baseName = sanitizeFilename(view.file?.basename || 'JBase');
  const tableName = sanitizeFilename(table.name || 'Table');
  let outPath = normalizePath(`${prefix}${baseName} - ${tableName}.${ext}`);
  let idx = 1;
  while (app.vault.getAbstractFileByPath(outPath)) {
    outPath = normalizePath(`${prefix}${baseName} - ${tableName} ${idx++}.${ext}`);
  }
  const created = await app.vault.create(outPath, content);
  new Notice(t(`已导出：${outPath}`, `Exported: ${outPath}`));
  return created;
}

module.exports = { tableToCsv, tableToMarkdown, exportActiveTable };
