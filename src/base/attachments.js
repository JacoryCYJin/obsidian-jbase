const { Modal, Notice, setIcon } = require('obsidian');
const { randomUUID } = require('node:crypto');
const { attachmentValues, rewriteAttachmentPaths } = require('./attachment-values');
const { t } = require('./i18n');

const isImage = item => /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/i.test(item.mime)
  && /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(item.path);
const segment = name => String(name || 'base').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+$/, 'base').slice(0, 100) || 'base';

async function discardImports(app, items) {
  for (const item of items) {
    const file = app.vault.getAbstractFileByPath(item.path);
    if (file && !file.children) await app.vault.trash(file, false);
  }
}
async function importAttachments(app, baseId, files, rowId) {
  const folder = rowId ? `assets/jbase/${segment(baseId)}/${segment(rowId)}` : 'assets/jbase/' + segment(baseId), created = [];
  try {
    let current = '';
    for (const part of folder.split('/')) {
      current = current ? current + '/' + part : part;
      const existing = app.vault.getAbstractFileByPath(current);
      if (existing && !existing.children) throw new Error(t('附件目录被文件占用。', 'The attachment folder is occupied by a file.'));
      if (!existing) {
        try { await app.vault.createFolder(current); }
        catch (error) { if (!app.vault.getAbstractFileByPath(current)?.children) throw error; }
      }
    }
    for (const file of files) {
      if (typeof file.arrayBuffer !== 'function') throw new Error(t('无法读取这个文件，请重新选择。', 'Cannot read this file. Choose it again.'));
      const id = randomUUID(), original = file.name || 'screenshot.png';
      const namedExtension = original.match(/\.([a-z0-9]{1,12})$/i)?.[1]?.toLowerCase();
      const extension = namedExtension || ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })[file.type];
      const base = segment(namedExtension ? original.slice(0, -namedExtension.length - 1) : original);
      const path = `${folder}/${base}-${id}${extension ? '.' + extension : ''}`;
      const bytes = await file.arrayBuffer();
      await app.vault.createBinary(path, bytes);
      const imageMime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' })[extension];
      created.push({ id, path, name: original, mime: file.type || imageMime || 'application/octet-stream', size: bytes.byteLength });
    }
    return attachmentValues(created);
  } catch (error) {
    try { await discardImports(app, created); }
    catch (cleanupError) { console.error('JBase unlinked attachment copies:', created, cleanupError); }
    throw error;
  }
}

function openAttachment(app, item) {
  const file = app.vault.getAbstractFileByPath(item.path);
  if (!file || file.children) { new Notice(t('附件文件缺失，请重新添加：', 'Attachment missing. Add it again: ') + item.name); return; }
  if (isImage(item)) {
    class ImagePreview extends Modal {
      onOpen() {
        this.setTitle(item.name); this.modalEl.classList.add('fe-base-attachment-preview-modal'); this.contentEl.classList.add('fe-base-image-preview');
        const image = this.contentEl.ownerDocument.createElement('img');
        image.src = app.vault.getResourcePath(file); image.alt = item.name;
        image.addEventListener('error', () => {
          image.remove(); this.contentEl.textContent = t('图片无法加载，请检查文件是否损坏。', 'Cannot display this image. Check the file.');
        });
        this.contentEl.appendChild(image);
      }
      onClose() { this.contentEl.replaceChildren(); }
    }
    const preview = new ImagePreview(app); preview.open(); return preview;
  } else {
    return Promise.resolve(app.workspace.openLinkText(item.path, '', true)).catch(error => new Notice(error.message));
  }
}

async function downloadAttachment(app, item, doc = document) {
  const file = app.vault.getAbstractFileByPath(item.path);
  if (!file || file.children) throw new Error(t('附件文件缺失：', 'Attachment missing: ') + item.name);
  const bytes = await app.vault.readBinary(file);
  const win = doc.defaultView, url = win.URL.createObjectURL(new win.Blob([bytes], { type: item.mime || 'application/octet-stream' }));
  const link = doc.createElement('a'); link.href = url; link.download = item.name; link.hidden = true;
  try { doc.body.appendChild(link); link.click(); }
  finally { link.remove(); win.setTimeout(() => win.URL.revokeObjectURL(url), 1000); }
  return { name: item.name, size: bytes.byteLength };
}

function revealAttachmentFolder(app, item) {
  const file = app.vault.getAbstractFileByPath(item.path);
  if (!file || file.children) {
    new Notice(t('附件文件缺失，请重新添加：', 'Attachment missing. Add it again: ') + item.name);
    return;
  }
  if (typeof app.showInFolder === 'function') {
    app.showInFolder(item.path);
    return;
  }
  new Notice(t('当前环境不支持打开本地文件夹。', 'Opening the local folder is not supported here.'));
}

function renderAttachmentControl(host, options) {
  const { app, baseId, rowId, getValues, setValues, alive = () => true, compact = false, onManage } = options;
  const doc = host.ownerDocument, dragType = 'application/x-jbase-attachment', controlId = randomUUID();
  host.classList.add('fe-base-attachments', compact ? 'is-compact' : 'is-expanded');
  host.setAttribute('role', 'group'); host.setAttribute('aria-label', t('附件', 'Attachments')); host.tabIndex = 0;
  let busy = false, dragging = null;
  const button = (parent, label, icon, run, className = '') => {
    const node = doc.createElement('button'); node.type = 'button'; node.className = `fe-base-attachment-button clickable-icon ${className}`;
    node.title = label; node.setAttribute('aria-label', label); if (icon) setIcon(node, icon);
    node.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); run(); }); parent.appendChild(node); return node;
  };
  const report = error => { console.error('JBase attachments:', error); new Notice(error.message); };
  const show = id => {
    const item = attachmentValues(getValues()).find(value => value.id === id);
    if (item) return openAttachment(app, item);
  };
  const commit = async (next, focusId) => {
    if (busy || !alive()) return;
    busy = true;
    try { await setValues(next); }
    catch (error) { report(error); }
    finally {
      busy = false;
      if (host.isConnected) {
        paint();
        if (focusId) [...host.querySelectorAll('[data-attachment-id]')].find(node => node.dataset.attachmentId === focusId)?.querySelector('.fe-base-attachment-move')?.focus();
      }
    }
  };
  const reorder = (id, targetId, after = false) => {
    const items = attachmentValues(getValues()), source = items.findIndex(item => item.id === id);
    if (source < 0 || id === targetId || !items.some(item => item.id === targetId)) return;
    const [item] = items.splice(source, 1), target = items.findIndex(value => value.id === targetId);
    items.splice(target + (after ? 1 : 0), 0, item);
    if (items.every((item, index) => item.id === attachmentValues(getValues())[index].id)) return;
    return commit(items, id);
  };
  const add = async files => {
    if (busy || !files.length || !alive()) return;
    busy = true; paint();
    let imported = [], linked = false;
    try {
      imported = await importAttachments(app, baseId, files, rowId);
      if (!alive()) { await discardImports(app, imported); return; }
      await setValues([...attachmentValues(getValues()), ...imported]); linked = true;
    } catch (error) {
      if (imported.length && !linked) try { await discardImports(app, imported); } catch (cleanupError) { console.error(cleanupError); }
      report(error);
    } finally { busy = false; if (host.isConnected) paint(); }
  };
  const choose = () => {
    const input = doc.createElement('input'); input.type = 'file'; input.multiple = true;
    input.addEventListener('change', () => { void add([...input.files]); }); input.click();
  };
  const artwork = (parent, item) => {
    const file = app.vault.getAbstractFileByPath(item.path), missing = !file || !!file.children;
    if (!missing && isImage(item)) {
      parent.classList.remove('is-file');
      const image = doc.createElement('img'); image.src = app.vault.getResourcePath(file); image.alt = item.name;
      image.loading = 'lazy'; image.draggable = false; parent.appendChild(image);
      image.addEventListener('error', () => {
        const icon = doc.createElement('span'); icon.className = 'fe-base-attachment-file-icon'; setIcon(icon, 'file-warning'); image.replaceWith(icon);
        parent.classList.add('is-missing', 'is-file'); parent.title = t('图片无法加载：', 'Cannot load image: ') + item.name;
      });
    } else {
      parent.classList.add('is-file');
      const icon = doc.createElement('span'); icon.className = 'fe-base-attachment-file-icon';
      setIcon(icon, missing ? 'file-warning' : 'file'); parent.appendChild(icon);
      if (!compact && !missing) {
        const ext = doc.createElement('span'); ext.className = 'fe-base-attachment-extension';
        ext.textContent = item.name.split('.').length > 1 ? item.name.split('.').pop().slice(0, 8).toUpperCase() : 'FILE'; parent.appendChild(ext);
      }
    }
    parent.classList.toggle('is-missing', missing);
    return missing;
  };
  const paint = () => {
    host.replaceChildren();
    const items = attachmentValues(getValues()), shown = compact ? items.slice(0, 3) : items;
    if (compact) {
      const addButton = button(host, t('添加附件', 'Add attachments'), 'plus', choose, 'fe-base-attachment-add');
      addButton.disabled = busy; addButton.feBaseEdit = onManage || choose;
      const strip = doc.createElement('div'); strip.className = 'fe-base-attachment-strip'; host.appendChild(strip);
      for (const item of shown) {
        const open = button(strip, item.name, '', () => show(item.id), 'fe-base-attachment-open');
        open.feBaseEdit = onManage; artwork(open, item);
      }
      if (items.length > shown.length) {
        const more = doc.createElement('span'); more.className = 'fe-base-attachment-overflow'; more.textContent = '+' + (items.length - shown.length); strip.appendChild(more);
      }
      if (onManage) {
        const manage = button(host, t('管理附件', 'Manage attachments'), 'chevron-down', onManage, 'fe-base-attachment-manage');
        manage.setAttribute('aria-haspopup', 'dialog'); manage.setAttribute('aria-expanded', 'false'); manage.feBaseEdit = onManage;
      }
    } else {
      const gallery = doc.createElement('div'); gallery.className = 'fe-base-attachment-gallery'; host.appendChild(gallery);
      for (const item of shown) {
        const card = doc.createElement('div'); card.className = 'fe-base-attachment-item'; card.dataset.attachmentId = item.id; gallery.appendChild(card);
        const missing = !app.vault.getAbstractFileByPath(item.path);
        const label = missing ? t('文件缺失：', 'Missing: ') + item.name : item.name;
        const open = button(card, label, '', () => show(item.id), 'fe-base-attachment-open'); artwork(open, item);
        const overlay = doc.createElement('div'); overlay.className = 'fe-base-attachment-overlay'; card.appendChild(overlay);
        const name = doc.createElement('span'); name.className = 'fe-base-attachment-name'; name.textContent = label; name.title = label; overlay.appendChild(name);
        const remove = button(overlay, t('移除附件：', 'Remove attachment: ') + item.name, 'x', () => {
          void commit(attachmentValues(getValues()).filter(value => value.id !== item.id));
        }, 'fe-base-attachment-remove'); remove.disabled = busy;
        const actions = doc.createElement('div'); actions.className = 'fe-base-attachment-actions'; overlay.appendChild(actions);
        button(actions, t('预览附件：', 'Preview attachment: ') + item.name, 'eye', () => show(item.id), 'fe-base-attachment-preview');
        const download = button(actions, t('下载附件：', 'Download attachment: ') + item.name, 'download', () => {
          void downloadAttachment(app, item, doc).catch(report);
        }, 'fe-base-attachment-download'); download.disabled = missing;
        const reveal = button(actions, t('打开附件所在文件夹：', 'Show in folder: ') + item.name, 'folder-open', () => {
          revealAttachmentFolder(app, item);
        }, 'fe-base-attachment-reveal'); reveal.disabled = missing;
        const move = button(actions, t('拖动调整顺序（Alt + 左右方向键）', 'Drag to reorder (Alt + Left/Right)'), 'move', () => {}, 'fe-base-attachment-move');
        move.draggable = false; move.disabled = busy;
        let pointerDrag = null;
        const clearDrop = () => host.querySelectorAll('.is-drop-before,.is-drop-after,.is-dragging').forEach(node => node.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging'));
        const dropTarget = event => {
          const target = doc.elementFromPoint(event.clientX, event.clientY)?.closest('.fe-base-attachment-item');
          return target && gallery.contains(target) ? target : null;
        };
        move.addEventListener('pointerdown', event => {
          if (event.button !== 0 || busy || !alive()) return;
          event.preventDefault(); event.stopPropagation(); move.focus();
          pointerDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
          move.setPointerCapture(event.pointerId);
        });
        move.addEventListener('pointermove', event => {
          if (!pointerDrag || pointerDrag.id !== event.pointerId) return;
          if (!pointerDrag.active && Math.hypot(event.clientX - pointerDrag.x, event.clientY - pointerDrag.y) < 5) return;
          pointerDrag.active = true; clearDrop(); card.classList.add('is-dragging');
          const target = dropTarget(event);
          if (target && target !== card) {
            const rect = target.getBoundingClientRect();
            target.classList.add(event.clientX > rect.left + rect.width / 2 ? 'is-drop-after' : 'is-drop-before');
          }
        });
        move.addEventListener('pointerup', event => {
          if (!pointerDrag || pointerDrag.id !== event.pointerId) return;
          const active = pointerDrag.active, target = dropTarget(event); pointerDrag = null;
          if (move.hasPointerCapture(event.pointerId)) move.releasePointerCapture(event.pointerId);
          clearDrop();
          if (active && target && target !== card) {
            const rect = target.getBoundingClientRect();
            void reorder(item.id, target.dataset.attachmentId, event.clientX > rect.left + rect.width / 2);
          }
        });
        move.addEventListener('pointercancel', () => { pointerDrag = null; clearDrop(); });
        move.addEventListener('lostpointercapture', () => { pointerDrag = null; clearDrop(); });
        move.addEventListener('dragstart', event => {
          if (busy || !alive() || !event.dataTransfer) { event.preventDefault(); return; }
          event.stopPropagation(); dragging = item.id; card.classList.add('is-dragging');
          event.dataTransfer.setData(dragType, JSON.stringify({ controlId, id: item.id })); event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setDragImage?.(card, card.clientWidth / 2, card.clientHeight / 2);
        });
        move.addEventListener('dragend', () => { dragging = null; host.querySelectorAll('.is-drop-before,.is-drop-after,.is-dragging').forEach(node => node.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging')); });
        move.addEventListener('keydown', event => {
          if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const values = attachmentValues(getValues()), index = values.findIndex(value => value.id === item.id), next = index + (event.key === 'ArrowLeft' ? -1 : 1);
          if (next >= 0 && next < values.length) void reorder(item.id, values[next].id, next > index);
        });
        card.addEventListener('dragover', event => {
          if (!dragging || busy || ![...(event.dataTransfer?.types || [])].includes(dragType)) return;
          event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move';
          const rect = card.getBoundingClientRect(), after = event.clientX > rect.left + rect.width / 2;
          card.classList.toggle('is-drop-after', after); card.classList.toggle('is-drop-before', !after);
        });
        card.addEventListener('dragleave', event => { if (!card.contains(event.relatedTarget)) card.classList.remove('is-drop-before', 'is-drop-after'); });
        card.addEventListener('drop', event => {
          if (![...(event.dataTransfer?.types || [])].includes(dragType)) return;
          event.preventDefault(); event.stopPropagation();
          let source; try { source = JSON.parse(event.dataTransfer.getData(dragType)); } catch { return; }
          if (source.controlId !== controlId || source.id !== dragging) return;
          const rect = card.getBoundingClientRect(); dragging = null;
          card.classList.remove('is-drop-before', 'is-drop-after');
          void reorder(source.id, item.id, event.clientX > rect.left + rect.width / 2);
        });
      }
      const addButton = button(host, t('添加本地文件', 'Add local files'), 'plus', choose, 'fe-base-attachment-add');
      const text = doc.createElement('span'); text.textContent = t('添加本地文件', 'Add local files'); addButton.appendChild(text);
      addButton.disabled = busy; addButton.feBaseEdit = choose;
      if (!items.length && !busy) {
        const hint = doc.createElement('span'); hint.className = 'fe-base-attachment-hint'; hint.textContent = t('拖入文件或粘贴截图', 'Drop files or paste a screenshot'); host.appendChild(hint);
      }
    }
    if (busy) {
      const status = doc.createElement('span'); status.setAttribute('role', 'status'); status.textContent = t('正在保存附件…', 'Saving attachments…'); host.appendChild(status);
    }
    host.setAttribute('aria-busy', String(busy));
  };
  host.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])];
    if (!files.length) return; event.preventDefault(); event.stopPropagation(); void add(files);
  });
  host.addEventListener('dragover', event => {
    if ([...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); event.stopPropagation(); host.classList.add('is-drag-over'); }
  });
  host.addEventListener('dragleave', event => { if (!host.contains(event.relatedTarget)) host.classList.remove('is-drag-over'); });
  host.addEventListener('drop', event => {
    const files = [...(event.dataTransfer?.files || [])]; if (!files.length) return;
    event.preventDefault(); event.stopPropagation(); host.classList.remove('is-drag-over'); void add(files);
  });
  paint();
  return { add, choose, open: show, refresh: paint, get busy() { return busy; } };
}

function registerAttachmentReferences(plugin) {
  const { app } = plugin;
  let stopped = false, queue = Promise.resolve();
  const pending = new Map(), timers = new Set();
  const openViews = file => {
    const views = []; app.workspace.iterateAllLeaves(({ view }) => {
      if (view.file?.path === file.path && view.getViewType?.() === 'jbase') views.push(view);
    }); return views;
  };
  const apply = async (file, oldPath, newPath, folder) => {
    const views = openViews(file);
    if (views.some(view => view.finishCellEdit || view.isDirty)) throw new Error(t('表格有未保存编辑，保存后将重试附件引用更新。', 'Save the table to retry updating attachment references.'));
    const source = await app.vault.read(file), root = JSON.parse(source);
    if (!rewriteAttachmentPaths(root, oldPath, newPath, folder)) return;
    require('./modified-time').updateModifiedTimes(source, root);
    const next = JSON.stringify(root, null, 2) + '\n';
    await app.vault.process(file, current => {
      if (stopped || current !== source || openViews(file).some(view => view.finishCellEdit || view.isDirty)) {
        throw new Error(t('表格正在编辑，保存后将重试附件引用更新。', 'The table is being edited. Save it to retry the attachment update.'));
      }
      return next;
    });
    for (const view of openViews(file)) if (!view.isDirty && !view.finishCellEdit) view.setViewData(next, false);
  };
  const run = file => {
    queue = queue.catch(() => {}).then(async () => {
      if (stopped) return;
      const jobs = pending.get(file);
      if (!jobs) return;
      while (jobs.length) {
        try { await apply(file, ...jobs[0]); jobs.shift(); }
        catch (error) {
          console.error('JBase attachment references:', error); new Notice(error.message);
          break;
        }
      }
      if (!jobs.length) pending.delete(file);
    });
  };
  plugin.registerEvent(app.vault.on('rename', (file, oldPath) => {
    if (file.extension === 'j-base') return; // Vault-relative references survive a database rename.
    for (const baseFile of app.vault.getFiles().filter(item => item.extension === 'j-base')) {
      if (!pending.has(baseFile)) pending.set(baseFile, []);
      pending.get(baseFile).push([oldPath, file.path, !!file.children]); run(baseFile);
    }
  }));
  plugin.registerEvent(app.vault.on('modify', file => {
    if (!pending.has(file) || stopped) return;
    const timer = setTimeout(() => { timers.delete(timer); if (!stopped) run(file); }, 0);
    timers.add(timer);
  }));
  plugin.registerEvent(app.vault.on('delete', file => {
    app.workspace.iterateAllLeaves(({ view }) => {
      if (view.getViewType?.() !== 'jbase' || view.finishCellEdit || view.isDirty) return;
      const root = view.base || view.doc;
      const referenced = (root?.tables || (root ? [root] : [])).some(table => table.fields.some(field => field.type === 'attachment'
        && table.rows.some(row => attachmentValues(row.values[field.id]).some(item => item.path === file.path || item.path.startsWith(file.path + '/')))));
      if (referenced) view.render?.();
    });
  }));
  plugin.register(() => { stopped = true; pending.clear(); for (const timer of timers) clearTimeout(timer); timers.clear(); });
  return { idle: () => queue };
}

module.exports = { downloadAttachment, revealAttachmentFolder, importAttachments, discardImports, renderAttachmentControl, openAttachment, registerAttachmentReferences, isImage };
