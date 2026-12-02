const { setIcon } = require('obsidian');
const { primaryField, fieldById, groupRows } = require('./model');
const { iconButton } = require('./grid');
const { MODIFIED_TIME } = require('./modified-time');

function renderKanban(surface, host, records) {
  const { doc, view } = surface, rows = records.filter(row => !row.parentId), field = fieldById(doc, view.groupBy) || doc.fields.find(item => item.id === 'status') || doc.fields[0];
  if (!field) { host.createDiv({ cls: 'fe-base-empty', text: '请先添加用于看板分组的字段。' }); return; }
  const canMove = field.type !== MODIFIED_TIME;
  const grouped = groupRows(doc, rows, field.id), byId = new Map(grouped.map(group => [group.id, group]));
  const groups = (field.options || []).map(option => byId.get(option.id) || { id: option.id, label: option.name, option, rows: [] });
  for (const group of grouped) if (!group.option) groups.push(group);
  const board = host.createDiv({ cls: 'fe-base-board' });
  for (const group of groups) {
    const column = board.createDiv({ cls: 'fe-base-board-column' }); column.dataset.groupId = group.id;
    const header = column.createDiv({ cls: 'fe-base-board-header' });
    if (group.option) header.createSpan({ cls: `fe-base-tag fe-base-tag-${group.option.color}`, text: group.label }); else header.createSpan({ text: group.label });
    header.createSpan({ cls: 'fe-base-board-count', text: String(group.rows.length) });
    if (canMove) iconButton(header, '在此分组添加记录', 'plus', () => surface.addRow(group));
    const cards = column.createDiv({ cls: 'fe-base-board-cards' });
    for (const row of group.rows) {
      const card = cards.createDiv({ cls: 'fe-base-card', attr: { draggable: String(canMove), tabindex: '0', role: 'button', 'aria-label': `编辑记录 ${row.values[primaryField(doc).id] || ''}` } });
      card.dataset.rowId = row.id;
      card.createDiv({ cls: 'fe-base-card-title', text: row.values[primaryField(doc).id] || '未命名记录' });
      const meta = card.createDiv({ cls: 'fe-base-card-meta' });
      for (const item of doc.fields.filter(item => item.id !== primaryField(doc).id && item.id !== field.id).slice(0, 4)) {
        const value = row.values[item.id];
        if (item.type === 'checkbox' || value === '' || value == null || Array.isArray(value) && !value.length) continue;
        if (item.type === 'singleSelect') meta.appendChild(surface.optionTag(item, value));
        else if (item.type === 'multiSelect') for (const id of value) meta.appendChild(surface.optionTag(item, id));
        else meta.createSpan({ cls: 'fe-base-card-value', text: surface.display(item, value) });
      }
      if (row.values.notes) card.createDiv({ cls: 'fe-base-card-notes', text: row.values.notes });
      card.addEventListener('click', () => surface.openRecord(row));
      card.addEventListener('keydown', event => { if (event.key === 'Enter') surface.openRecord(row); });
      card.addEventListener('dragstart', event => { event.dataTransfer.setData('text/jdoc-base-row', row.id); event.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
    }
    if (!canMove) continue;
    column.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('text/jdoc-base-row')) { event.preventDefault(); column.classList.add('is-drop-target'); } });
    column.addEventListener('dragleave', () => column.classList.remove('is-drop-target'));
    column.addEventListener('drop', event => {
      event.preventDefault(); column.classList.remove('is-drop-target');
      const row = doc.rows.find(item => item.id === event.dataTransfer.getData('text/jdoc-base-row'));
      if (row) surface.moveRowToGroup(row, field, group);
    });
  }
  if (!rows.length) host.createDiv({ cls: 'fe-base-empty', text: '当前视图没有可显示的记录。' });
}
module.exports = { renderKanban };
