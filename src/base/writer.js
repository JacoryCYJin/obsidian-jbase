const { normalizeDocument, normalizeBaseDocument } = require('./model');
const { updateModifiedTimes } = require('./modified-time');

function fileFor(app, path) {
  const file = app.vault.getFileByPath(path);
  if (!file) throw new Error('找不到多维表格文件：' + path);
  return file;
}
function locate(value, tableName) {
  if (Array.isArray(value.tables)) {
    const base = normalizeBaseDocument(value);
    const table = base.tables.find(item => item.id === tableName || item.name === tableName);
    if (!table) throw new Error('当前容器中找不到数据表：' + tableName);
    return { root: base, table };
  }
  const table = normalizeDocument(value);
  if (table.id !== tableName && table.name !== tableName) throw new Error('当前文件不是目标数据表：' + tableName);
  return { root: table, table };
}
function baseViews(app, path) {
  const views = [];
  app.workspace.iterateAllLeaves(leaf => {
    if (leaf.view?.file?.path === path && typeof leaf.view.isDirty === 'boolean') views.push(leaf.view);
  });
  return views;
}
async function readBaseDocument(app, path, tableName) {
  const file = fileFor(app, path);
  const value = JSON.parse(await app.vault.read(file));
  const { table } = locate(value, tableName);
  return JSON.parse(JSON.stringify(table));
}
async function updateBaseDocument(app, path, tableName, change) {
  const file = fileFor(app, path);
  const check = () => {
    if (baseViews(app, path).some(view => view.isDirty || view.finishCellEdit)) {
      throw new Error('该多维表格存在未保存编辑，请先保存后再通过接口写入。');
    }
  };
  check();
  const source = await app.vault.read(file);
  const { root, table } = locate(JSON.parse(source), tableName);
  await change(table, root);
  updateModifiedTimes(source, root);
  locate(root, tableName);
  check();
  await app.vault.process(file, current => {
    check();
    if (current !== source) throw new Error('多维表格文件在写入前发生变化。');
    return JSON.stringify(root, null, 2) + '\n';
  });
  return readBaseDocument(app, path, tableName);
}
module.exports = { readBaseDocument, updateBaseDocument };
