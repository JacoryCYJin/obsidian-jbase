const { Notice, normalizePath } = require('obsidian');
const { JDocBaseView, VIEW_TYPE } = require('./view');
const { createEmptyBase } = require('./model');
const { JDocBaseImportModal } = require('./import-modal');
const { readBaseDocument, updateBaseDocument } = require('./writer');

function registerJBase(plugin) {
  plugin.readBase = (path, tableName) => readBaseDocument(plugin.app, path, tableName);
  plugin.updateBase = (path, tableName, change) => updateBaseDocument(plugin.app, path, tableName, change);
  const baseUi = '.fe-base-view,.fe-base-config-popover,.fe-base-table-menu,.fe-base-create-menu,.fe-base-multiselect,.fe-base-search-popover';
  const suppressTooltip = event => {
    if (event.target.closest?.(baseUi)) event.stopPropagation();
  };
  plugin.registerDomEvent(window, 'mouseover', suppressTooltip, true);
  plugin.registerDomEvent(window, 'pointerover', suppressTooltip, true);
  const tooltipObserver = new MutationObserver(() => {
    const hovered = [...document.querySelectorAll(baseUi)].some(element => element.matches(':hover'));
    if (hovered) for (const tooltip of document.querySelectorAll('.tooltip')) tooltip.remove();
  });
  tooltipObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  plugin.register(() => tooltipObserver.disconnect());
  plugin.registerView(VIEW_TYPE, leaf => new JDocBaseView(leaf));
  plugin.registerExtensions(['j-base'], VIEW_TYPE);
  plugin.addCommand({ id: 'import-jbase', name: '从飞书导入多维表格', callback: () => new JDocBaseImportModal(plugin.app, plugin.app.workspace.getActiveFile()).open() });
  plugin.addCommand({ id: 'create-base', name: '新建多维表格', callback: async () => {
    try {
      const active = plugin.app.workspace.getActiveFile(), folder = active?.parent?.path;
      const prefix = folder && folder !== '/' ? `${folder}/` : '';
      let path = normalizePath(`${prefix}未命名多维表格.j-base`), index = 1;
      while (plugin.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${prefix}未命名多维表格 ${index++}.j-base`);
      const file = await plugin.app.vault.create(path, JSON.stringify(createEmptyBase(), null, 2) + '\n');
      const leaf = plugin.app.workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path } });
    } catch (error) { console.error('JDoc Base create:', error); new Notice('新建多维表格失败：' + error.message); }
  } });
}
module.exports = { registerJBase };
