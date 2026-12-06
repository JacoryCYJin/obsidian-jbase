const { Notice, setIcon } = require('obsidian');
const { orderedFields, primaryField, createRow, TYPE_ICONS, urlParts, toggleMultiSelectValue } = require('./model');
const { isSystemTimeField } = require('./modified-time');
const { renderRatingStars } = require('./field-editor');
const { select } = require('./panel');
const { createDateInput, closeDatePickers } = require('./date-picker');

function openAddRecordDrawer(surface) {
  surface.closeConfigPanel?.();
  if (surface.recordDrawer?.isConnected) {
    surface.closeRecordDrawer?.();
    return;
  }
  surface.closeRecordDrawer?.();
  if (!surface.doc) return;
  const fields = orderedFields(surface.doc, surface.view);
  const primary = primaryField(surface.doc);
  let draft = createRow(surface.doc.fields).values;
  let keepOpen = false;
  let attachmentControls = [];
  const table = surface.doc, baseId = surface.base?.id || table.id;

  const drawer = surface.contentEl.createDiv({ cls: 'fe-base-record-drawer', attr: { role: 'dialog', 'aria-label': '添加记录' } });
  surface.recordDrawer = drawer;
  const close = () => {
    closeDatePickers();
    document.querySelector('.fe-base-multiselect')?.remove();
    drawer.remove();
    if (surface.recordDrawer === drawer) surface.recordDrawer = null;
    surface.closeRecordDrawer = null;
    document.removeEventListener('keydown', onKeydown, true);
  };
  const onKeydown = event => {
    if (event.key === 'Escape' && !document.querySelector('.fe-base-multiselect')) {
      event.stopPropagation(); close();
    }
  };
  surface.closeRecordDrawer = close;
  document.addEventListener('keydown', onKeydown, true);

  const topBar = drawer.createDiv({ cls: 'fe-base-drawer-topbar' });
  const closeBtn = topBar.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '关闭' } });
  setIcon(closeBtn, 'x');
  closeBtn.addEventListener('click', close);

  const body = drawer.createDiv({ cls: 'fe-base-drawer-body' });
  const titleEl = body.createDiv({ cls: 'fe-base-drawer-title', text: '未命名记录' });
  const list = body.createDiv({ cls: 'fe-base-drawer-fields' });

  const syncTitle = () => {
    const text = surface.display(primary, draft[primary.id]).trim();
    titleEl.textContent = text || '未命名记录';
    titleEl.classList.toggle('is-placeholder', !text);
  };

  const openOptionPicker = (anchor, field, multi, onChange) => {
    const existing = document.querySelector('.fe-base-multiselect');
    if (existing) {
      const same = existing.feBaseAnchor === anchor;
      if (existing.feBaseClose) existing.feBaseClose(); else existing.remove();
      if (same) return;
    }
    const panel = document.body.createDiv({ cls: `fe-base-multiselect ${multi ? '' : 'fe-base-single-select'}`, attr: { role: 'dialog', 'aria-label': `选择${field.name}` } });
    const closePicker = () => { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); };
    panel.feBaseAnchor = anchor;
    panel.feBaseClose = closePicker;
    if (!multi) {
      const emptyBtn = panel.createEl('button', { cls: 'fe-base-select-empty clickable-icon', attr: { type: 'button' }, text: '未填写' });
      emptyBtn.addEventListener('click', () => { draft[field.id] = ''; closePicker(); onChange(); });
      for (const option of field.options || []) {
        const btn = panel.createEl('button', { cls: 'fe-base-select-option clickable-icon', attr: { type: 'button' } });
        btn.appendChild(surface.optionTag(field, option.id));
        btn.addEventListener('click', () => { draft[field.id] = option.id; closePicker(); onChange(); });
      }
    } else {
      const checkMap = new Map();
      for (const option of field.options || []) {
        const label = panel.createEl('label');
        const check = label.createEl('input', { attr: { type: 'checkbox' } });
        check.checked = (draft[field.id] || []).includes(option.id);
        checkMap.set(option.id, check);
        label.appendChild(surface.optionTag(field, option.id));
        check.addEventListener('change', () => {
          const next = toggleMultiSelectValue(field, draft[field.id], option.id, check.checked);
          draft[field.id] = next;
          for (const [optId, cb] of checkMap) cb.checked = next.includes(optId);
          onChange();
        });
      }
    }
    const rect = anchor.getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`;
    panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
    const dismiss = event => { if (!panel.contains(event.target) && !anchor.contains(event.target)) closePicker(); };
    document.addEventListener('pointerdown', dismiss, true);
  };

  const renderFields = () => {
    attachmentControls = [];
    list.replaceChildren();
    syncTitle();
    let firstInput = null;
    for (const field of fields) {
      const rowEl = list.createDiv({ cls: 'fe-base-drawer-row' });
      const label = rowEl.createDiv({ cls: 'fe-base-drawer-label' });
      setIcon(label, TYPE_ICONS[field.type] || 'type');
      label.createSpan({ text: field.name });
      const control = rowEl.createDiv({ cls: 'fe-base-drawer-control' });

      if (field.type === 'attachment') {
        const { renderAttachmentControl } = require('./attachments');
        attachmentControls.push(renderAttachmentControl(control, {
          app: surface.app, baseId, alive: () => drawer.isConnected && surface.doc === table,
          getValues: () => draft[field.id], setValues: values => { draft[field.id] = values; },
        }));
      } else if (isSystemTimeField(field)) {
        control.createSpan({ cls: 'fe-base-drawer-readonly', text: '提交后自动生成' });
      } else if (field.type === 'singleSelect' || field.type === 'multiSelect') {
        const isMulti = field.type === 'multiSelect';
        const trigger = control.createEl('button', { cls: 'fe-base-drawer-select clickable-icon', attr: { type: 'button' } });
        const paintSelect = () => {
          trigger.replaceChildren();
          const vals = isMulti ? (Array.isArray(draft[field.id]) ? draft[field.id] : []) : (draft[field.id] ? [draft[field.id]] : []);
          if (!vals.length) {
            trigger.createSpan({ cls: 'fe-base-drawer-placeholder', text: '请选择选项' });
          } else {
            for (const id of vals) {
              const tag = surface.optionTag(field, id);
              const clear = tag.createEl('span', { cls: 'fe-base-drawer-tag-x', text: '×' });
              clear.addEventListener('click', event => {
                event.stopPropagation();
                draft[field.id] = isMulti ? vals.filter(item => item !== id) : '';
                paintSelect();
              });
              trigger.appendChild(tag);
            }
          }
        };
        paintSelect();
        trigger.addEventListener('click', () => openOptionPicker(trigger, field, isMulti, paintSelect));
      } else if (field.type === 'checkbox') {
        const input = control.createEl('input', { attr: { type: 'checkbox', 'aria-label': field.name } });
        input.checked = !!draft[field.id];
        input.addEventListener('change', () => { draft[field.id] = input.checked; });
      } else if (field.type === 'rating') {
        const paintRating = () => {
          control.replaceChildren();
          renderRatingStars(control, field, draft[field.id], next => { draft[field.id] = next; paintRating(); });
        };
        paintRating();
      } else if (field.type === 'link') {
        const candidates = surface.doc.rows.map(candidate => [
          candidate.id,
          surface.display(primary, candidate.values[primary.id]) || candidate.id,
        ]);
        const sel = select(control, field.name, draft[field.id]?.[0] || '', [['', '请选择记录'], ...candidates], next => {
          draft[field.id] = next ? [next] : [];
        });
        sel.classList.add('fe-base-drawer-input', 'fe-base-drawer-select-trigger');
      } else if (field.type === 'date') {
        createDateInput(control, {
          value: draft[field.id] || '',
          label: field.name,
          inputClass: 'fe-base-drawer-input',
          onChange: val => { draft[field.id] = val; },
        });
      } else if (['number', 'currency', 'progress'].includes(field.type)) {
        const input = control.createEl('input', { cls: 'fe-base-drawer-input', attr: { type: 'number', step: 'any', placeholder: '请输入数值', 'aria-label': field.name } });
        input.value = draft[field.id] === '' || draft[field.id] == null ? '' : String(draft[field.id]);
        input.addEventListener('input', () => { draft[field.id] = input.value === '' ? '' : Number(input.value); });
      } else if (field.type === 'url') {
        const input = control.createEl('input', { cls: 'fe-base-drawer-input', attr: { type: 'url', placeholder: '请输入超链接', 'aria-label': field.name } });
        input.value = urlParts(draft[field.id]).url;
        input.addEventListener('input', () => { draft[field.id] = input.value.trim(); });
      } else {
        const input = control.createEl('textarea', { cls: 'fe-base-drawer-textarea', attr: { rows: '1', placeholder: '请输入内容', 'aria-label': field.name } });
        input.value = draft[field.id] || '';
        input.addEventListener('input', () => {
          draft[field.id] = input.value;
          if (field === primary) syncTitle();
        });
        if (!firstInput) firstInput = input;
      }
    }
    if (firstInput) queueMicrotask(() => firstInput.focus());
  };

  const footer = drawer.createDiv({ cls: 'fe-base-drawer-footer' });
  const submitBtn = footer.createEl('button', { cls: 'fe-base-drawer-submit', attr: { type: 'button' }, text: '提交' });
  const contLabel = footer.createEl('label', { cls: 'fe-base-drawer-continue' });
  const contCheck = contLabel.createEl('input', { attr: { type: 'checkbox' } });
  contLabel.appendText('提交后继续添加记录');
  contCheck.addEventListener('change', () => { keepOpen = contCheck.checked; });

  submitBtn.addEventListener('click', () => {
    if (attachmentControls.some(control => control.busy)) { new Notice('请等待附件保存完成。'); return; }
    const payload = JSON.parse(JSON.stringify(draft));
    if (surface.visibleLimit >= surface.doc.rows.length) surface.visibleLimit = surface.doc.rows.length + 1;
    surface.mutate(() => { surface.doc.rows.push(createRow(surface.doc.fields, payload)); });
    new Notice('已添加记录');
    if (keepOpen) {
      draft = createRow(surface.doc.fields).values;
      renderFields();
    } else {
      close();
    }
  });

  renderFields();
}

module.exports = { openAddRecordDrawer };
