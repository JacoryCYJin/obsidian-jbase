function attachmentValues(value) {
  if (value == null || value === '') return [];
  if (!Array.isArray(value)) throw new Error('附件字段需要文件列表。');
  const ids = new Set();
  return value.map(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || typeof item.path !== 'string' || !item.path || /[\\\u0000-\u001f]/.test(item.path)
      || item.path.split('/').some(part => !part || part === '.' || part === '..')
      || /^[a-z][\w+.-]*:/i.test(item.path) || typeof item.name !== 'string' || !item.name
      || typeof item.mime !== 'string' || !Number.isFinite(item.size) || item.size < 0) {
      throw new Error('附件信息无效，请重新添加文件。');
    }
    ids.add(item.id);
    return { id: item.id, path: item.path, name: item.name, mime: item.mime, size: item.size };
  });
}

function rewriteAttachmentPaths(root, oldPath, newPath, folder = false) {
  let changed = false;
  for (const table of root.tables || [root]) for (const field of table.fields || []) {
    if (field.type !== 'attachment') continue;
    for (const row of table.rows || []) {
      const original = attachmentValues(row.values[field.id]);
      const next = original.map(item => {
        if (item.path !== oldPath && !(folder && item.path.startsWith(oldPath + '/'))) return item;
        changed = true;
        return { ...item, path: newPath + item.path.slice(oldPath.length), name: folder ? item.name : newPath.split('/').at(-1) };
      });
      if (next.some((item, index) => item !== original[index])) row.values[field.id] = next;
    }
  }
  return changed;
}

module.exports = { attachmentValues, rewriteAttachmentPaths };
