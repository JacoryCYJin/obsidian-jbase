const { primaryField, gridFields, groupRows, kanbanGroupRule } = require('./model');
const { iconButton } = require('./grid');
const { MODIFIED_TIME } = require('./modified-time');

function appendFieldValue(container, surface, field, value) {
  if (field.type === 'singleSelect') {
    container.appendChild(surface.optionTag(field, value));
    return;
  }
  if (field.type === 'multiSelect') {
    for (const id of value) container.appendChild(surface.optionTag(field, id));
    return;
  }
  if (field.type === 'checkbox') {
    container.createSpan({ cls: 'fe-base-card-value', text: value ? '已勾选' : '未勾选' });
    return;
  }
  container.createSpan({ cls: 'fe-base-card-value', text: surface.display(field, value) });
}

function renderKanban(surface, host, records) {
  const { doc, view } = surface;
  const rows = records.filter(row => !row.parentId);
  const { field, direction } = kanbanGroupRule(doc, view, surface.primaryView);
  if (!field) { host.createDiv({ cls: 'fe-base-empty', text: '请先添加用于看板分组的字段。' }); return; }
  const canMove = field.type !== MODIFIED_TIME;
  const grouped = groupRows(doc, rows, field.id), byId = new Map(grouped.map(group => [group.id, group]));
  const rawGroups = (field.options || []).map(option => byId.get(option.id) || { id: option.id, label: option.name, option, rows: [] });
  for (const group of grouped) if (!group.option) rawGroups.push(group);
  const emptyBuckets = rawGroups.filter(group => !group.option && group.id === '');
  const valueBuckets = rawGroups.filter(group => group.option || group.id !== '');
  if (direction === 'desc') valueBuckets.reverse();
  const groups = [...valueBuckets, ...emptyBuckets];

  const isCompact = view.cardDensity === 'compact';
  const showFieldNames = !!view.showCardFieldNames;
  const board = host.createDiv({ cls: `fe-base-board${isCompact ? ' is-compact' : ''}` });
  const primary = primaryField(doc);
  const cardFields = gridFields(doc, view).filter(item => item.id !== primary?.id && item.id !== field.id);

  for (const group of groups) {
    const laneCls = group.option?.color
      ? `fe-base-board-column fe-base-lane fe-base-lane-${group.option.color}`
      : 'fe-base-board-column fe-base-lane';
    const column = board.createDiv({ cls: laneCls });
    column.dataset.groupId = group.id;
    const header = column.createDiv({ cls: 'fe-base-board-header' });
    if (group.option) header.createSpan({ cls: `fe-base-tag fe-base-tag-${group.option.color}`, text: group.label });
    else header.createSpan({ cls: 'fe-base-board-header-label', text: group.label });
    header.createSpan({ cls: 'fe-base-board-count', text: String(group.rows.length) });
    if (canMove) {
      const preset = group.id
        ? (field.type === 'multiSelect' ? [group.id] : group.id)
        : (field.type === 'multiSelect' ? [] : '');
      iconButton(header, '在此分组添加记录', 'plus', () => surface.addRow({ values: { [field.id]: preset } }));
    }
    const cards = column.createDiv({ cls: 'fe-base-board-cards' });
    for (const row of group.rows) {
      const titleText = primary ? (row.values[primary.id] || '未命名记录') : '未命名记录';
      const card = cards.createDiv({ cls: 'fe-base-card', attr: { draggable: String(canMove), tabindex: '0', role: 'button', 'aria-label': `编辑记录 ${titleText}` } });
      card.dataset.rowId = row.id;
      card.createDiv({ cls: 'fe-base-card-title', text: titleText });

      const nonEmptyFields = cardFields.filter(item => {
        const value = row.values[item.id];
        if (item.type === 'checkbox') return value === true;
        return !(value === '' || value == null || (Array.isArray(value) && !value.length));
      });

      if (nonEmptyFields.length) {
        if (showFieldNames) {
          const list = card.createDiv({ cls: 'fe-base-card-fields' });
          for (const item of nonEmptyFields) {
            const line = list.createDiv({ cls: 'fe-base-card-field' });
            line.createSpan({ cls: 'fe-base-card-field-name', text: item.name });
            const valHost = line.createDiv({ cls: 'fe-base-card-field-val' });
            appendFieldValue(valHost, surface, item, row.values[item.id]);
          }
        } else {
          const metaItems = nonEmptyFields.filter(item => item.id !== 'notes');
          if (metaItems.length) {
            const meta = card.createDiv({ cls: 'fe-base-card-meta' });
            for (const item of metaItems) appendFieldValue(meta, surface, item, row.values[item.id]);
          }
          const notesField = nonEmptyFields.find(item => item.id === 'notes');
          if (notesField) card.createDiv({ cls: 'fe-base-card-notes', text: surface.display(notesField, row.values[notesField.id]) });
        }
      }

      card.addEventListener('click', () => surface.openRecord(row));
      card.addEventListener('keydown', event => { if (event.key === 'Enter') surface.openRecord(row); });
      card.addEventListener('dragstart', event => { event.dataTransfer.setData('text/jdoc-base-row', row.id); event.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
    }
    if (!canMove) continue;
    column.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('text/jdoc-base-row')) { event.preventDefault(); column.classList.add('is-drop-target'); } });
    column.addEventListener('dragleave', event => { if (!column.contains(event.relatedTarget)) column.classList.remove('is-drop-target'); });
    column.addEventListener('drop', event => {
      event.preventDefault(); column.classList.remove('is-drop-target');
      const row = doc.rows.find(item => item.id === event.dataTransfer.getData('text/jdoc-base-row'));
      if (row) surface.moveRowToGroup(row, field, group);
    });
  }
  if (!rows.length) host.createDiv({ cls: 'fe-base-empty', text: '当前视图没有可显示的记录。' });
}
module.exports = { renderKanban };
