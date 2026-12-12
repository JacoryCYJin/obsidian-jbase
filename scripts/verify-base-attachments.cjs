const assert = require('node:assert/strict');
const Module = require('node:module');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.document = dom.window.document; global.window = dom.window;
const previews = [], notices = [];
class Modal {
  constructor(app) { this.app = app; this.modalEl = document.createElement('div'); this.contentEl = document.createElement('div'); this.contentEl.empty = () => this.contentEl.replaceChildren(); this.modalEl.appendChild(this.contentEl); }
  setTitle(title) { this.title = title; }
  open() { document.body.appendChild(this.modalEl); this.onOpen?.(); previews.push(this); }
  close() { this.onClose?.(); this.modalEl.remove(); }
}
class Setting {
  constructor(parent) { this.controlEl = document.createElement('div'); parent.appendChild(this.controlEl); }
  setName() { return this; }
  addButton(build) {
    const node = document.createElement('button'); this.controlEl.appendChild(node);
    const api = { setButtonText: text => { node.textContent = text; return api; }, setCta: () => api, onClick: callback => { node.addEventListener('click', callback); return api; } };
    build(api); return this;
  }
}
const originalLoad = Module._load;
Module._load = function (request, parent, main) {
  if (request === 'obsidian') return { Modal, Setting, Notice: class { constructor(message) { notices.push(message); } },
    setIcon: (node, icon) => { node.dataset.icon = icon; }, getLanguage: () => 'en', TextFileView: class {}, Scope: class {}, normalizePath: value => value };
  return originalLoad.call(this, request, parent, main);
};
const { attachmentValues, rewriteAttachmentPaths } = require('../src/base/attachment-values');
const { importAttachments, renderAttachmentControl, openAttachment, downloadAttachment, registerAttachmentReferences } = require('../src/base/attachments');
const { createEmptyBase, createField, createRow, normalizeBaseDocument, displayValue } = require('../src/base/model');
const { tableToCsv, tableToMarkdown } = require('../src/base/export');
const { matchesCondition } = require('../src/base/conditions');
const { parseCell } = require('../src/base/clipboard');
const { RecordModal } = require('../src/base/modals');
const { GridInteraction } = require('../src/base/interaction');
Module._load = originalLoad;

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const source = (name = '截图.png', bytes = [1, 2, 3]) => ({ name, type: 'image/png', arrayBuffer: async () => Uint8Array.from(bytes).buffer });
function environment() {
  const files = new Map(), handlers = {}, cleanups = [], views = [], trash = [], opened = [], shownInFolder = [];
  const addFolder = path => {
    if (files.has(path)) return files.get(path);
    const file = { path, children: [] }; files.set(path, file); return file;
  };
  const add = (path, text = '') => { const file = { path, name: path.split('/').at(-1), extension: path.split('.').at(-1), text, bytes: Buffer.from(text) }; files.set(path, file); return file; };
  const emit = (name, ...args) => { for (const handler of handlers[name] || []) handler(...args); };
  const app = { showInFolder: path => shownInFolder.push(path), vault: {
    getAbstractFileByPath: path => files.get(path), getFiles: () => [...files.values()].filter(file => !file.children),
    createFolder: async path => { if (files.has(path)) throw Error('exists'); return addFolder(path); },
    createBinary: async (path, bytes) => { if (files.has(path)) throw Error('exists'); const file = add(path); file.bytes = Buffer.from(bytes); return file; },
    read: async file => file.text,
    process: async (file, update) => { file.text = update(file.text); emit('modify', file); },
    trash: async file => { trash.push(file); files.delete(file.path); },
    getResourcePath: file => 'app://local/' + encodeURI(file.path),
    on: (name, handler) => { (handlers[name] ||= []).push(handler); return {}; },
  }, workspace: { iterateAllLeaves: callback => views.forEach(view => callback({ view })), openLinkText: async (...args) => opened.push(args) } };
  const plugin = { app, registerEvent() {}, register: fn => cleanups.push(fn) };
  return { app, plugin, files, add, addFolder, emit, cleanups, views, trash, opened, shownInFolder };
}
function baseWith(item) {
  const base = createEmptyBase('附件库'), table = base.tables[0], field = createField('附件', 'attachment');
  table.fields.push(field); table.rows.push(createRow(table.fields, { title: '任务', [field.id]: item ? [item] : [] }));
  return { base, table, field, row: table.rows[0] };
}

(async () => {
  const e = environment();
  const items = await importAttachments(e.app, 'base_dev_log', [source(), source()]);
  assert.equal(items.length, 2); assert.notEqual(items[0].path, items[1].path);
  assert(items.every(item => item.path.startsWith('assets/jbase/base_dev_log/')));
  assert.deepEqual(e.files.get(items[0].path).bytes, Buffer.from([1, 2, 3])); assert.equal(items[0].size, 3);
  assert.equal(items[0].name, '截图.png');
  const rowItems = await importAttachments(e.app, 'base_dev_log', [source('按行.png')], 'row_001');
  assert(rowItems[0].path.startsWith('assets/jbase/base_dev_log/row_001/'));
  console.log('PASS attachments are independent Vault copies, keep names and never overwrite same-name files');

  for (const path of ['../secret.png', '/secret.png', 'assets/../secret.png', 'https://example.com/a.png', 'a\\b.png']) {
    assert.throws(() => attachmentValues([{ ...items[0], path }]), /附件信息无效/);
  }
  assert.throws(() => attachmentValues([items[0], items[0]]), /附件信息无效/);
  assert.throws(() => attachmentValues('fake file'), /文件列表/);
  assert.deepEqual(attachmentValues(''), []);
  const { base, table, field, row } = baseWith(items[0]);
  normalizeBaseDocument(base); assert.deepEqual(createRow(table.fields).values[field.id], []);
  assert.equal(displayValue(field, row.values[field.id]), '截图.png');
  assert(matchesCondition(row, table, { field: field.id, operator: 'contains', value: '截图' }));
  assert(!matchesCondition(row, table, { field: field.id, operator: 'empty' }));
  const csv = tableToCsv(table), md = tableToMarkdown(table);
  assert(csv.includes(items[0].path)); assert(md.includes('[截图.png](<assets/'));
  assert(!csv.includes('[object Object]')); assert(!md.includes('[object Object]'));
  assert.throws(() => parseCell(field, 'image.png'), /添加附件/);
  assert.deepEqual(parseCell(field, ''), []);
  console.log('PASS attachment validation, empty values, search/filter and CSV/Markdown links');

  // A partially failed batch removes only the new copies, keeping previous attachments.
  const before = e.files.size;
  await assert.rejects(importAttachments(e.app, 'base_dev_log', [source(), { name: 'bad.png', type: 'image/png', arrayBuffer: async () => { throw Error('read failed'); } }]), /read failed/);
  assert.equal(e.files.size, before); assert(e.files.has(items[0].path));

  // Exercise the actual controls: add, preview, remove and missing-file state.
  const host = document.createElement('div'); document.body.appendChild(host); let value = [];
  const control = renderAttachmentControl(host, { app: e.app, baseId: 'ui', rowId: 'row_ui_1', getValues: () => value, setValues: next => { value = next; } });
  await control.add([source()]); assert.equal(value.length, 1); assert(host.querySelector('img'));
  assert(value[0].path.startsWith('assets/jbase/ui/row_ui_1/'));
  host.querySelector('.fe-base-attachment-open').click();
  assert(previews.at(-1).contentEl.querySelector('img').src.startsWith('app://local/'));
  previews.at(-1).close();
  const path = value[0].path;
  host.querySelector('.fe-base-attachment-reveal').click();
  assert.equal(e.shownInFolder.at(-1), path);
  host.querySelector('button[aria-label^="Remove attachment"]').click(); await tick();
  assert.equal(value.length, 0); assert(e.files.has(path), 'Removing the association must not delete the file');
  value = [{ ...items[0], path: 'assets/missing.png' }]; control.refresh();
  assert(host.textContent.includes('Missing:')); host.querySelector('.fe-base-attachment-open').click();
  assert.equal(host.querySelector('.fe-base-attachment-reveal').disabled, true);
  assert(notices.some(text => text.includes('Attachment missing')));
  console.log('PASS attachment controls add, preview, unlink without deletion, and report missing files');

  // Pasted files and dropped files take the same import path.
  value = [];
  const paste = new dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { files: [source('粘贴.png')] } }); host.dispatchEvent(paste);
  await tick(); assert(paste.defaultPrevented); assert.equal(value[0].name, '粘贴.png');
  const drop = new dom.window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', { value: { files: [source('拖入.png')] } }); host.dispatchEvent(drop);
  await tick(); assert(drop.defaultPrevented); assert.equal(value[1].name, '拖入.png');

  // Cancellation or navigation during file I/O must never attach to a stale record.
  let live = true, finish;
  const delayedHost = document.body.appendChild(document.createElement('div'));
  const delayed = renderAttachmentControl(delayedHost, { app: e.app, baseId: 'delayed', alive: () => live,
    getValues: () => [], setValues: () => assert.fail('Must not attach after navigation') });
  const pending = delayed.add([{ name: 'later.png', type: 'image/png', arrayBuffer: () => new Promise(resolve => { finish = resolve; }) }]);
  while (!finish) await tick(); assert(delayed.busy); live = false; finish(Uint8Array.from([4]).buffer); await pending;
  assert(![...e.files.keys()].some(path => path.startsWith('assets/jbase/delayed/') && path.endsWith('.png')));
  console.log('PASS paste/drop, partial import rollback and canceled-record cleanup');

  // Record details operate on a draft, and cannot save while an import is pending.
  const original = { [field.id]: [items[0]] }; let saved = null;
  const modal = new RecordModal(e.app, [field], original, next => { saved = next; }, { baseId: 'modal' }); modal.open();
  await modal.attachmentControls[0].add([source('详情.png')]);
  assert.equal(original[field.id].length, 1); assert.equal(modal.values[field.id].length, 2);
  [...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === '保存').click();
  assert.equal(saved[field.id].length, 2);
  const compact = document.body.appendChild(document.createElement('div')); let managed = 0;
  renderAttachmentControl(compact, { app: e.app, baseId: 'compact', getValues: () => items, setValues() {}, compact: true, onManage: () => managed++ });
  compact.querySelector('button').feBaseEdit(); assert.equal(managed, 1);

  // A table-focused paste must import into one attachment cell, never erase text cells.
  const interaction = Object.create(GridInteraction.prototype); let routed = 0;
  interaction.editing = () => false; interaction.bounds = () => ({ top: 0, bottom: 0, left: 0, right: 0 }); interaction.fields = [field];
  interaction.adapter = { getRowData: () => row }; interaction.surface = { addAttachmentFiles: async () => { routed++; } };
  interaction.paste({ target: host, preventDefault() {}, clipboardData: { files: [source()] } }); await tick(); assert.equal(routed, 1);
  interaction.fields = [{ type: 'text' }]; interaction.paste({ target: host, preventDefault() {}, clipboardData: { files: [source()] } });
  assert.equal(routed, 1);
  console.log('PASS record draft isolation and table keyboard/paste routing');

  // Horizontal gallery actions reorder identities, keeping file copies and rejecting foreign drags.
  {
    const galleryHost = document.body.appendChild(document.createElement('div'));
    let values = [...items];
    renderAttachmentControl(galleryHost, { app: e.app, baseId: 'gallery', getValues: () => values, setValues: next => { values = next; } });
    const dragData = new Map();
    const transfer = { types: ['application/x-jbase-attachment'], files: [], setData: (key, value) => dragData.set(key, value), getData: key => dragData.get(key), setDragImage() {} };
    const event = (type, target, x = 0) => {
      const evt = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(evt, { dataTransfer: { value: transfer }, clientX: { value: x } }); target.dispatchEvent(evt); return evt;
    };
    const first = galleryHost.querySelector('.fe-base-attachment-move');
    const lastCard = galleryHost.querySelectorAll('.fe-base-attachment-item')[1];
    event('dragstart', first); event('dragover', lastCard, 1); event('drop', lastCard, 1); await tick();
    assert.deepEqual(values.map(item => item.id), [items[1].id, items[0].id]);
    galleryHost.querySelector('.fe-base-attachment-move').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })); await tick();
    assert.deepEqual(values.map(item => item.id), items.map(item => item.id));
    dragData.set('application/x-jbase-attachment', JSON.stringify({ controlId: 'foreign', id: items[0].id }));
    event('drop', galleryHost.querySelector('.fe-base-attachment-item'), 1); await tick();
    assert.deepEqual(values.map(item => item.id), items.map(item => item.id));
    assert(values.every(item => e.files.has(item.path)));
    assert.equal(galleryHost.querySelectorAll('.fe-base-attachment-download').length, 2);
    let clicked = null, revoked = null;
    const oldClick = dom.window.HTMLAnchorElement.prototype.click, oldTimeout = dom.window.setTimeout;
    dom.window.URL.createObjectURL = () => 'blob:test-attachment'; dom.window.URL.revokeObjectURL = url => { revoked = url; };
    dom.window.HTMLAnchorElement.prototype.click = function () { clicked = { name: this.download, url: this.href }; };
    dom.window.setTimeout = fn => { fn(); return 0; };
    e.app.vault.readBinary = async file => Uint8Array.from(file.bytes).buffer;
    try {
      const downloaded = await downloadAttachment(e.app, items[0], document);
      assert.deepEqual(clicked, { name: items[0].name, url: 'blob:test-attachment' });
      assert.equal(downloaded.size, 3); assert.equal(revoked, 'blob:test-attachment');
      await assert.rejects(downloadAttachment(e.app, { ...items[0], path: 'missing' }, document), /Attachment missing/);
    } finally { dom.window.HTMLAnchorElement.prototype.click = oldClick; dom.window.setTimeout = oldTimeout; }
    galleryHost.remove();
    console.log('PASS gallery drag/keyboard reordering, foreign-drag isolation, download bytes/name and URL cleanup');
  }


  // Manual file and folder renames update every matching field, not unrelated text.
  {
    const x = environment(); x.add(items[0].path, 'bytes');
    const doc = baseWith(items[0]); doc.row.values.title = items[0].path;
    const file = x.add('测试.j-base', JSON.stringify(doc.base)); const manager = registerAttachmentReferences(x.plugin);
    const newPath = items[0].path.replace(/[^/]+$/, '新名称.png');
    x.emit('rename', { path: newPath, extension: 'png' }, items[0].path); await manager.idle();
    let actual = JSON.parse(file.text).tables[0].rows[0].values;
    assert.equal(actual[doc.field.id][0].path, newPath); assert.equal(actual[doc.field.id][0].name, '新名称.png'); assert.equal(actual.title, items[0].path);
    x.emit('rename', { path: '归档', children: [] }, 'assets/jbase/base_dev_log'); await manager.idle();
    actual = JSON.parse(file.text).tables[0].rows[0].values;
    assert.equal(actual[doc.field.id][0].path, '归档/新名称.png');
    x.cleanups.forEach(fn => fn());
  }
  // Keep rename order when a table is dirty; retry the whole chain after its save.
  {
    const x = environment(); const doc = baseWith(items[0]); const file = x.add('编辑中.j-base', JSON.stringify(doc.base));
    const view = { file, getViewType: () => 'jbase', isDirty: true, setViewData() {} }; x.views.push(view);
    const manager = registerAttachmentReferences(x.plugin); const middle = 'assets/middle.png', end = 'assets/end.png';
    const log = console.error; console.error = () => {};
    try {
      x.emit('rename', { path: middle, extension: 'png' }, items[0].path);
      x.emit('rename', { path: end, extension: 'png' }, middle); await manager.idle();
      assert.equal(JSON.parse(file.text).tables[0].rows[0].values[doc.field.id][0].path, items[0].path);
      view.isDirty = false; x.emit('modify', file); await tick(); await manager.idle();
      assert.equal(JSON.parse(file.text).tables[0].rows[0].values[doc.field.id][0].path, end);
    } finally { console.error = log; x.cleanups.forEach(fn => fn()); }
  }
  assert(rewriteAttachmentPaths(base, items[0].path, 'assets/another.png'));
  console.log('PASS file/folder reference maintenance, dirty-table protection, ordered retries and lifecycle');
  dom.window.close();
  console.log('JBASE_ATTACHMENTS_TESTS_OK');
})().catch(error => { console.error(error); dom.window.close(); process.exitCode = 1; });
