const { Modal, Setting, Notice, normalizePath } = require('obsidian');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { readJDocTable } = require('./jdoc-cli');
const { convertJDocSnapshot } = require('./import');

class JDocBaseImportModal extends Modal {
  constructor(app, currentFile) { super(app); this.currentFile = currentFile; }
  onOpen() {
    this.setTitle('从飞书导入多维表格');
    const value = { baseToken: '', tableId: '', cliPath: join(homedir(), '.npm-global/bin/lark-cli'), configDir: join(homedir(), '.lark-cli-jiezibucai') };
    new Setting(this.contentEl).setName('Base token').setDesc('飞书多维表格的 Base token，不是登录令牌。').addText(text => text.setPlaceholder('例如：RYdf…').onChange(next => { value.baseToken = next.trim(); }));
    new Setting(this.contentEl).setName('数据表 ID').setDesc('需要导入的表 ID，也可以使用当前表名。').addText(text => text.setPlaceholder('例如：tbl…').onChange(next => { value.tableId = next.trim(); }));
    const advanced = this.contentEl.createEl('details'); advanced.createEl('summary', { text: 'CLI 设置' });
    new Setting(advanced).setName('CLI 路径').addText(text => text.setValue(value.cliPath).onChange(next => { value.cliPath = next.trim(); }));
    new Setting(advanced).setName('配置目录').addText(text => text.setValue(value.configDir).onChange(next => { value.configDir = next.trim(); }));
    this.status = this.contentEl.createEl('p', { cls: 'fe-base-import-status' }); this.status.hide();
    let busy = false;
    const button = new Setting(this.contentEl).addButton(control => control.setButtonText('读取并导入').setCta().onClick(async () => {
      if (busy) return;
      busy = true; control.setDisabled(true).setButtonText('正在读取…'); this.status.show(); this.status.setText('正在验证身份并读取飞书数据。');
      try {
        const result = await readJDocTable({ ...value, onProgress: message => this.status.setText(message) });
        const converted = convertJDocSnapshot(result.snapshot, result.tableName, result.tableId, result.primaryFieldId);
        const view = this.app.workspace.activeLeaf?.view;
        if (view?.file?.path === this.currentFile?.path && view.base && typeof view.addImportedTable === 'function') {
          view.addImportedTable(converted.document);
          new Notice(`已将“${result.tableName}”加入“${view.base.name}”：${converted.document.rows.length} 条记录，${converted.document.fields.length} 个字段。`);
        } else {
          const folder = this.currentFile?.parent?.path && this.currentFile.parent.path !== '/' ? `${this.currentFile.parent.path}/` : '';
          const basename = result.tableName.replace(/[\\/:*?"<>|]/g, '-');
          let path = normalizePath(`${folder}${basename}.j-base`), index = 1;
          while (this.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}${basename} ${index++}.j-base`);
          const file = await this.app.vault.create(path, JSON.stringify(converted.document, null, 2) + '\n');
          const leaf = this.app.workspace.getLeaf(false);
          await leaf.setViewState({ type: 'jbase', state: { file: file.path } });
          new Notice(`已导入“${result.tableName}”：${converted.document.rows.length} 条记录，${converted.document.fields.length} 个字段。`);
        }
        if (converted.warnings.length) new Notice(converted.warnings.join('\n'), 10000);
        this.close();
      } catch (error) {
        console.error('JDoc Base import:', error); this.status.setText(error.message); new Notice('导入失败：' + error.message);
        control.setDisabled(false).setButtonText('重新读取并导入'); busy = false;
      }
    }));
  }
  onClose() { this.contentEl.empty(); }
}
module.exports = { JDocBaseImportModal };
