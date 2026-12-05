const { Modal, Setting, Notice } = require('obsidian');
const { FIELD_TYPES, displayValue, optionById, urlParts, ratingRange, uid } = require('./model');
const { isSystemTimeField } = require('./modified-time');
const { openDatePicker, closeDatePickers } = require('./date-picker');

class TextPrompt extends Modal {
  constructor(app, title, initial, onSave) { super(app); this.titleText = title; this.initial = initial; this.onSave = onSave; }
  onOpen() {
    this.setTitle(this.titleText); let value = this.initial;
    new Setting(this.contentEl).setName('名称').addText(text => { text.setValue(value).onChange(next => { value = next; }); text.inputEl.addEventListener('keydown', event => { if (event.key === 'Enter') submit(); }); });
    const submit = () => { if (!value.trim()) return; this.close(); this.onSave(value.trim()); };
    new Setting(this.contentEl).addButton(button => button.setButtonText('确定').setCta().onClick(submit));
  }
  onClose() { closeDatePickers(); this.contentEl.empty(); }
}
class ConfirmModal extends Modal {
  constructor(app, title, message, action) { super(app); this.titleText = title; this.message = message; this.action = action; }
  onOpen() {
    this.setTitle(this.titleText); this.contentEl.createEl('p', { text: this.message });
    new Setting(this.contentEl).addButton(button => button.setButtonText('取消').onClick(() => this.close()))
      .addButton(button => button.setButtonText('确认').setWarning().onClick(() => { this.close(); this.action(); }));
  }
  onClose() { closeDatePickers(); this.contentEl.empty(); }
}
class FieldModal extends Modal {
  constructor(app, onSave, field = null) {
    super(app); this.onSave = onSave; this.existing = field;
    this.value = JSON.parse(JSON.stringify(field || { id: uid('field'), name: '', type: 'text', width: 180, options: [] }));
  }
  onOpen() {
    this.setTitle(this.existing ? '编辑字段' : '新增字段');
    const value = this.value;
    new Setting(this.contentEl).setName('标题').addText(text => text.setValue(value.name).onChange(name => { value.name = name; }));
    new Setting(this.contentEl).setName('描述').addTextArea(text => text.setValue(value.description || '').onChange(description => { value.description = description; }));
    const details = this.contentEl.createDiv();
    const renderDetails = () => {
      details.empty();
      if (['singleSelect', 'multiSelect'].includes(value.type)) {
        const options = details.createDiv({ cls: 'fe-base-field-options' });
        value.options.forEach((option, index) => {
          const row = options.createDiv({ cls: 'fe-base-config-row' });
          const { reorder, select, input, iconButton } = require('./panel');
          reorder(options, row, value.options, index, renderDetails);
          select(row, '选项颜色', option.color || 'gray', [['gray', '灰色'], ['red', '红色'], ['orange', '橙色'], ['yellow', '黄色'], ['green', '绿色'], ['blue', '蓝色'], ['purple', '紫色']], color => { option.color = color; });
          input(row, '选项名称', option.name, name => { option.name = name; });
          iconButton(row, '删除选项', 'x', () => { value.options.splice(index, 1); renderDetails(); });
        });
        new Setting(details).addButton(button => button.setButtonText('添加选项').onClick(() => { value.options.push({ id: uid('option'), name: '', color: 'blue' }); renderDetails(); }));
        const defaults = new Setting(details).setName('默认值');
        if (value.type === 'singleSelect') defaults.addDropdown(dropdown => {
          dropdown.addOption('', '未填写'); for (const option of value.options) dropdown.addOption(option.id, option.name || '未命名选项');
          dropdown.setValue(typeof value.defaultValue === 'string' ? value.defaultValue : '').onChange(next => { value.defaultValue = next; });
        });
        else for (const option of value.options) {
          const label = defaults.controlEl.createEl('label'); label.appendText(option.name || '未命名选项');
          const check = label.createEl('input', { attr: { type: 'checkbox' } }); check.checked = Array.isArray(value.defaultValue) && value.defaultValue.includes(option.id);
          check.addEventListener('change', () => { const selected = new Set(Array.isArray(value.defaultValue) ? value.defaultValue : []); check.checked ? selected.add(option.id) : selected.delete(option.id); value.defaultValue = [...selected]; });
        }
      } else if (value.type === 'number') {
        new Setting(details).setName('数字格式').addDropdown(dropdown => dropdown.addOption('plain', '数字').addOption('percent', '百分比').setValue(value.numberFormat || 'plain').onChange(format => { value.numberFormat = format; }));
        new Setting(details).setName('小数位数').addDropdown(dropdown => { dropdown.addOption('', '自动'); for (let n = 0; n <= 4; n++) dropdown.addOption(String(n), String(n)); dropdown.setValue(value.precision == null ? '' : String(value.precision)).onChange(next => { if (next === '') delete value.precision; else value.precision = Number(next); }); });
        new Setting(details).setName('默认值').addText(text => { text.inputEl.type = 'number'; text.inputEl.step = 'any'; text.setValue(String(value.defaultValue ?? '')).onChange(next => { value.defaultValue = next === '' ? '' : Number(next); }); });
      } else if (value.type === 'date' || value.type === MODIFIED_TIME) {
        new Setting(details).setName('显示格式').addDropdown(dropdown => dropdown.addOption('dash', 'YYYY-MM-DD').addOption('slash', 'YYYY/MM/DD').setValue(value.dateFormat || 'dash').onChange(format => { value.dateFormat = format; }));
        if (value.type === MODIFIED_TIME) {
          new Setting(details).setName('时间显示格式').addDropdown(dropdown => dropdown.addOption('', '仅日期').addOption('minutes', '时:分').addOption('seconds', '时:分:秒').setValue(value.timeFormat || '').onChange(format => { value.timeFormat = format; }));
        } else {
          new Setting(details).setName('默认值').addText(text => {
            text.inputEl.placeholder = 'YYYY-MM-DD';
            text.setValue(value.defaultValue || '').onChange(next => { value.defaultValue = next; });
            text.inputEl.addEventListener('click', () => openDatePicker(text.inputEl, text.getValue(), { onSelect: iso => { text.setValue(iso); value.defaultValue = iso; } }));
          });
        }
      } else if (value.type === 'text') {
        new Setting(details).setName('默认值').addTextArea(text => text.setValue(value.defaultValue || '').onChange(next => { value.defaultValue = next; }));
      }
    };
    new Setting(this.contentEl).setName('字段类型').addDropdown(dropdown => {
      for (const [id, name] of FIELD_TYPES) dropdown.addOption(id, name);
      dropdown.setValue(value.type).onChange(type => { value.type = type; delete value.defaultValue; renderDetails(); });
    });
    this.contentEl.appendChild(details); renderDetails();
    new Setting(this.contentEl).addButton(button => button.setButtonText('取消').onClick(() => this.close()))
      .addButton(button => button.setButtonText('确定').setCta().onClick(() => {
        if (!value.name.trim()) { new Notice('请输入字段标题。'); return; }
        if (['singleSelect', 'multiSelect'].includes(value.type) && value.options.some(option => !option.name.trim())) { new Notice('请填写所有选项名称。'); return; }
        value.name = value.name.trim();
        if (this.onSave(value) !== false) this.close();
      }));
  }
  onClose() { closeDatePickers(); this.contentEl.empty(); }
}
class FieldGroupModal extends Modal {
  constructor(app, fields, group, onSave) { super(app); this.fields = fields; this.group = JSON.parse(JSON.stringify(group)); this.onSave = onSave; }
  onOpen() {
    this.setTitle('字段编组'); const group = this.group;
    new Setting(this.contentEl).setName('标题').addText(text => text.setValue(group.name).onChange(name => { group.name = name; }));
    new Setting(this.contentEl).setName('描述').addTextArea(text => text.setValue(group.description || '').onChange(description => { group.description = description; }));
    for (const field of this.fields) new Setting(this.contentEl).setName(field.name).addToggle(toggle => toggle.setValue(group.fields.includes(field.id)).onChange(checked => {
      group.fields = group.fields.filter(id => id !== field.id); if (checked) group.fields.push(field.id);
    }));
    new Setting(this.contentEl).addButton(button => button.setButtonText('取消').onClick(() => this.close()))
      .addButton(button => button.setButtonText('确定').setCta().onClick(() => { if (!group.name.trim() || !group.fields.length) { new Notice('请输入标题并选择字段。'); return; } this.onSave(group); this.close(); }));
  }
  onClose() { closeDatePickers(); this.contentEl.empty(); }
}
class RecordModal extends Modal {
  constructor(app, fields, values, onSave, attachmentContext = {}) { super(app); this.fields = fields; this.values = JSON.parse(JSON.stringify(values)); this.onSave = onSave; this.attachmentContext = attachmentContext; }
  onOpen() {
    this.recordAlive = true; this.attachmentControls = [];
    this.setTitle('编辑记录');
    for (const field of this.fields) {
      const setting = new Setting(this.contentEl).setName(field.name);
      if (field.type === 'attachment') {
        const { renderAttachmentControl } = require('./attachments');
        this.attachmentControls.push(renderAttachmentControl(setting.controlEl, {
          app: this.app, baseId: this.attachmentContext.baseId || 'records',
          alive: () => this.recordAlive && (this.attachmentContext.alive?.() ?? true),
          getValues: () => this.values[field.id], setValues: values => { this.values[field.id] = values; },
        }));
      } else if (isSystemTimeField(field)) {
        setting.controlEl.createSpan({ text: displayValue(field, this.values[field.id]) || '未填写' });
      } else if (field.type === 'link') {
        setting.addDropdown(dropdown => {
          dropdown.addOption('', '未填写');
          for (const option of field.recordOptions || []) dropdown.addOption(option.id, option.name || option.id);
          dropdown.setValue(this.values[field.id]?.[0] || '').onChange(value => { this.values[field.id] = value ? [value] : []; });
        });
      } else if (field.type === 'url') {
        const parts = urlParts(this.values[field.id]);
        const sync = () => {
          this.values[field.id] = !parts.url && !parts.text ? '' : parts.text ? { url: parts.url, text: parts.text } : parts.url;
        };
        setting.addText(text => text.setPlaceholder('超链接').setValue(parts.url).onChange(v => { parts.url = v; sync(); }))
          .addText(text => text.setPlaceholder('显示文本（可选）').setValue(parts.text).onChange(v => { parts.text = v; sync(); }));
      } else if (field.type === 'rating') {
        const [min, max] = ratingRange(field);
        setting.addDropdown(dropdown => {
          dropdown.addOption('', '未评分');
          for (let score = min; score <= max; score++) dropdown.addOption(String(score), `${score} 分`);
          dropdown.setValue(this.values[field.id] === '' || this.values[field.id] == null ? '' : String(this.values[field.id]))
            .onChange(value => { this.values[field.id] = value === '' ? '' : Number(value); });
        });
      } else if (field.type === 'text') {
        setting.addTextArea(text => text.setValue(this.values[field.id] || '').onChange(value => { this.values[field.id] = value; }));
      } else if (field.type === 'singleSelect') {
        setting.addDropdown(dropdown => {
          dropdown.addOption('', '未填写'); for (const option of field.options) dropdown.addOption(option.id, option.name);
          dropdown.setValue(this.values[field.id] || '').onChange(value => { this.values[field.id] = value; });
        });
      } else if (field.type === 'checkbox') {
        setting.addToggle(toggle => toggle.setValue(!!this.values[field.id]).onChange(value => { this.values[field.id] = value; }));
      } else if (field.type === 'multiSelect') {
        for (const option of field.options) {
          const label = setting.controlEl.createEl('label'); label.appendText(option.name);
          const input = label.createEl('input', { attr: { type: 'checkbox' } }); input.checked = (this.values[field.id] || []).includes(option.id);
          input.addEventListener('change', () => { const values = new Set(this.values[field.id] || []); input.checked ? values.add(option.id) : values.delete(option.id); this.values[field.id] = [...values]; });
        }
      } else {
        const isNum = ['number', 'currency', 'progress'].includes(field.type);
        setting.addText(text => {
          if (field.type === 'date') {
            text.inputEl.placeholder = 'YYYY-MM-DD';
            text.inputEl.addEventListener('click', () => openDatePicker(text.inputEl, text.getValue(), { onSelect: iso => { text.setValue(iso); this.values[field.id] = iso; } }));
          }
          if (isNum) { text.inputEl.type = 'number'; text.inputEl.step = 'any'; }
          text.setValue(String(this.values[field.id] ?? '')).onChange(value => { this.values[field.id] = isNum && value !== '' ? Number(value) : value; });
        });
      }
    }
    new Setting(this.contentEl).addButton(button => button.setButtonText('保存').setCta().onClick(() => {
      if (this.attachmentControls.some(control => control.busy)) { new Notice('请等待附件保存完成。'); return; }
      this.close(); this.onSave(this.values);
    }));
  }
  onClose() { this.recordAlive = false; closeDatePickers(); this.contentEl.empty(); }
}
module.exports = { ConfirmModal, FieldGroupModal, TextPrompt, FieldModal, RecordModal };
