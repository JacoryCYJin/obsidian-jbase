const { setIcon } = require('obsidian');
const { TYPE_ICONS, primaryField, orderedFields, removeFieldFromGroup, uid } = require('./model');
const { FieldModal } = require('./modals');
const { openFieldEditor } = require('./field-editor');
const { openPanel, openActionMenu, button, iconButton, reorder, select, segmented } = require('./panel');

function renderFieldListSection(content, surface, refresh) {
  let query = '';
  const searchWrap = content.createDiv({ cls: 'fe-base-field-search' });
  const searchIcon = searchWrap.createSpan({ cls: 'fe-base-field-search-icon' });
  setIcon(searchIcon, 'search');
  const search = searchWrap.createEl('input', { cls: 'fe-base-field-search-input', attr: { type: 'search', 'aria-label': '搜索字段', placeholder: '搜索字段' } });
  const list = content.createDiv({ cls: 'fe-base-field-list' });
  const paint = () => {
    list.empty();
    const view = surface.view;
    const fields = orderedFields(surface.doc, view), shownGroups = new Set();
    for (const field of fields.filter(field => field.name.toLowerCase().includes(query))) {
      const group = surface.doc.fieldGroups?.find(group => group.fields.includes(field.id));
      if (group && !shownGroups.has(group.id)) {
        shownGroups.add(group.id);
        const header = list.createDiv({ cls: 'fe-base-config-row fe-base-field-group' });
        header.createSpan({ text: group.name, attr: { title: group.description || '' } });
        iconButton(header, '显示或隐藏编组', 'eye', () => {
          surface.mutateView(() => {
            const current = surface.view;
            const hide = !group.fields.every(id => current.hiddenFields?.includes(id));
            const hidden = new Set(current.hiddenFields || []);
            for (const id of group.fields) if (id !== primaryField(surface.doc).id) hide ? hidden.add(id) : hidden.delete(id);
            current.hiddenFields = [...hidden];
          });
          paint();
        });
        iconButton(header, '编辑字段编组', 'pencil', () => surface.editFieldGroup(group, refresh));
        iconButton(header, '解散字段编组', 'ungroup', () => { surface.mutate(() => { surface.doc.fieldGroups = surface.doc.fieldGroups.filter(item => item.id !== group.id); }, false); surface.configurationChanged(); paint(); });
      }
      const row = list.createDiv({ cls: 'fe-base-config-row fe-base-field-list-row' }); row.dataset.fieldId = field.id;
      const index = fields.indexOf(field);
      if (field.id !== primaryField(surface.doc).id) reorder(list, row, fields, index, () => {
        const moved = fields[index], group = surface.doc.fieldGroups?.find(group => group.fields.includes(moved.id));
        const adjacent = [fields[index - 1], fields[index + 1]].filter(Boolean);
        if (group && !adjacent.some(field => group.fields.includes(field.id))) surface.mutate(() => removeFieldFromGroup(surface.doc, moved.id), false);
        surface.mutateView(() => { surface.view.fieldOrder = fields.map(field => field.id); });
        paint();
      });
      const label = row.createEl('button', { cls: 'fe-base-config-add fe-base-field-row-name clickable-icon', attr: { type: 'button', title: field.description || field.name } });
      const typeIcon = label.createSpan({ cls: 'fe-base-field-type-icon' });
      setIcon(typeIcon, TYPE_ICONS[field.type] || 'type');
      label.createSpan({ cls: 'fe-base-field-name-text', text: field.name });
      label.addEventListener('click', () => new FieldModal(surface.app, value => surface.saveField(value, field.id, refresh), field).open());
      if (view.hiddenFields?.includes(field.id)) row.classList.add('is-hidden-field');
      if (field.id === primaryField(surface.doc).id) {
        const lock = row.createSpan({ cls: 'fe-base-config-icon fe-base-field-lock', attr: { title: '主字段固定显示', 'aria-label': '主字段固定显示' } });
        setIcon(lock, 'lock-keyhole');
      } else {
        iconButton(row, view.hiddenFields?.includes(field.id) ? '显示字段' : '隐藏字段', view.hiddenFields?.includes(field.id) ? 'eye-off' : 'eye', () => {
          surface.mutateView(() => {
            const current = surface.view;
            const hidden = new Set(current.hiddenFields || []); hidden.has(field.id) ? hidden.delete(field.id) : hidden.add(field.id);
            current.hiddenFields = [...hidden];
          });
          paint();
        });
      }
      iconButton(row, '字段更多操作', 'ellipsis', event => {
        const items = [
          { title: '编辑', icon: 'pencil', onClick: () => openFieldEditor(surface, row, field, value => surface.saveField(value, field.id, refresh)) },
          { title: '创建编组', icon: 'group', onClick: () => surface.editFieldGroup({ id: uid('field-group'), name: '', fields: [field.id] }, refresh) },
        ];
        if (field.id !== primaryField(surface.doc).id) {
          items.push({ separator: true });
          items.push({ title: '删除', icon: 'trash-2', danger: true, onClick: () => surface.deleteField(field, refresh) });
        }
        openActionMenu(event, items, { label: '字段操作' });
      });
    }
  };
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); paint(); });
  paint();
  const footer = content.createDiv({ cls: 'fe-base-config-footer fe-base-field-panel-footer' });
  button(footer, '新增字段', () => new FieldModal(surface.app, value => surface.saveField(value, null, refresh)).open(), 'plus', 'fe-base-link-action');
  return search;
}

function openFieldPanel(surface, anchor) {
  openPanel(surface, anchor, '字段配置', (content, _close, refresh) => {
    renderFieldListSection(content, surface, refresh);
  }, false, { hideTitle: true, size: 'field' });
}

function openKanbanCardConfigPanel(surface, anchor) {
  openPanel(surface, anchor, '卡片配置', (content, _close, refresh) => {
    const view = surface.view;
    const top = content.createDiv({ cls: 'fe-base-card-config-top' });
    const densityRow = top.createDiv({ cls: 'fe-base-card-config-row' });
    densityRow.createSpan({ cls: 'fe-base-config-label', text: '展示模式' });
    segmented(densityRow, '展示模式', view.cardDensity === 'compact' ? 'compact' : 'regular', [['regular', '常规'], ['compact', '紧凑']], value => {
      surface.mutateView(() => { surface.view.cardDensity = value; });
      refresh();
    });
    const namesRow = top.createDiv({ cls: 'fe-base-card-config-row' });
    namesRow.createSpan({ cls: 'fe-base-config-label', text: '展示字段名' });
    const showNames = !!view.showCardFieldNames;
    const eyeBtn = iconButton(namesRow, showNames ? '隐藏字段名' : '展示字段名', showNames ? 'eye' : 'eye-off', () => {
      surface.mutateView(() => { surface.view.showCardFieldNames = !surface.view.showCardFieldNames; });
      refresh();
    });
    eyeBtn.classList.toggle('is-active', showNames);
    renderFieldListSection(content, surface, refresh);
  }, false, { hideTitle: true, size: 'field' });
}
function openViewPanel(surface, anchor) {
  const view = surface.beginViewEdit(true);
  openPanel(surface, anchor, '视图配置', content => {
    const row = content.createDiv({ cls: 'fe-base-view-config-row' });
    row.createSpan({ cls: 'fe-base-view-config-label', text: '选择父记录字段' });
    const links = surface.doc.fields.filter(field => field.type === 'link' && (!field.tableId || field.tableId === surface.doc.id));
    const choices = [['', '请选择父记录'], ...links.map(field => [field.id, field.name])];
    if (!Object.hasOwn(view, 'parentFieldId') && surface.doc.rows.some(row => row.parentId)) choices.splice(1, 0, ['legacy', '已有父子关系']);
    const picker = select(row, '父记录字段', view.parentFieldId ?? (choices.some(([id]) => id === 'legacy') ? 'legacy' : ''), choices, value => {
      if (value === 'legacy') delete view.parentFieldId; else view.parentFieldId = value;
      surface.configurationChanged();
    });
    picker.classList.add('fe-base-view-config-select');
    const footer = content.createDiv({ cls: 'fe-base-config-footer' });
    button(footer, '新增父记录字段', () => {
      const field = { id: uid('field'), name: '父记录', type: 'link', tableId: surface.doc.id, multiple: false, options: [], width: 180 };
      surface.mutate(() => {
        surface.doc.fields.push(field);
        for (const row of surface.doc.rows) row.values[field.id] = row.parentId ? [row.parentId] : [];
      }, false);
      view.parentFieldId = field.id; surface.configurationChanged(); surface.closeConfigPanel?.();
    }, 'plus', 'fe-base-link-action');
  }, false, { size: 'view' });
}
module.exports = { openFieldPanel, openViewPanel, openKanbanCardConfigPanel };
