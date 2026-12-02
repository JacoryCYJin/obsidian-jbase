const { Notice, normalizePath } = require('obsidian');
const { JDocBaseView, VIEW_TYPE } = require('./view');
const { createEmptyBase } = require('./model');
const { JDocBaseImportModal } = require('./import-modal');
const { readBaseDocument, updateBaseDocument } = require('./writer');
const { t } = require('./i18n');
const { exportActiveTable } = require('./export');

function registerJBase(plugin) {
  plugin.readBase = (path, tableName) => readBaseDocument(plugin.app, path, tableName);
  plugin.updateBase = (path, tableName, change) => updateBaseDocument(plugin.app, path, tableName, change);
  plugin.registerView(VIEW_TYPE, leaf => new JDocBaseView(leaf));
  plugin.registerExtensions(['j-base'], VIEW_TYPE);
  plugin.addCommand({ id: 'import-jbase', name: t('从飞书导入多维表格', 'Import Feishu Bitable'), callback: () => new JDocBaseImportModal(plugin.app, plugin.app.workspace.getActiveFile()).open() });
  plugin.addCommand({ id: 'create-base', name: t('新建多维表格', 'Create new database'), callback: async () => {
    try {
      const active = plugin.app.workspace.getActiveFile(), folder = active?.parent?.path;
      const prefix = folder && folder !== '/' ? `${folder}/` : '';
      const baseTitle = t('未命名多维表格', 'Untitled Base');
      let path = normalizePath(`${prefix}${baseTitle}.j-base`), index = 1;
      while (plugin.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${prefix}${baseTitle} ${index++}.j-base`);
      const file = await plugin.app.vault.create(path, JSON.stringify(createEmptyBase(), null, 2) + '\n');
      const leaf = plugin.app.workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path } });
    } catch (error) { console.error('JDoc Base create:', error); new Notice(t('新建多维表格失败：', 'Failed to create database: ') + error.message); }
  } });
  plugin.addCommand({ id: 'export-csv', name: t('导出当前表为 CSV', 'Export current table to CSV'), callback: () => void exportActiveTable(plugin.app, 'csv') });
  plugin.addCommand({ id: 'export-markdown', name: t('导出当前表为 Markdown', 'Export current table to Markdown'), callback: () => void exportActiveTable(plugin.app, 'md') });
}
module.exports = { registerJBase };
