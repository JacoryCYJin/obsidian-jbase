const fs = require('node:fs');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');

const APPLICATION_ID = 0x4a424153;
const SCHEMA_VERSION = 1;
const HEADER = Buffer.from('SQLite format 3\0');
const ENTITIES = ['data_tables', 'fields', 'records', 'views'];

function openDatabase(path, options = {}) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch (error) {
    throw new Error('当前 Obsidian 运行环境无法加载 SQLite。', { cause: error });
  }
  const db = new DatabaseSync(path, options);
  try {
    db.exec('PRAGMA busy_timeout = 1000; PRAGMA foreign_keys = ON;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function fullPath(app, file) {
  return app.vault.adapter?.getFullPath?.(file.path);
}

function sqlitePathFor(app, file) {
  const path = fullPath(app, file);
  if (!path) return null;
  const fd = fs.openSync(path, 'r');
  try {
    const header = Buffer.alloc(HEADER.length);
    return fs.readSync(fd, header) === HEADER.length && header.equals(HEADER) ? path : null;
  } finally {
    fs.closeSync(fd);
  }
}

function checkSchema(db) {
  if (db.prepare('PRAGMA application_id').get().application_id !== APPLICATION_ID
    || db.prepare('PRAGMA user_version').get().user_version !== SCHEMA_VERSION) {
    throw new Error('此 SQLite 文件不是当前插件支持的 JBase 格式。');
  }
}

function transaction(db, action, write = false) {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction !== false) db.exec('ROLLBACK');
    throw error;
  }
}

function entries(root) {
  const { tables, ...metadata } = root;
  const state = Object.fromEntries(ENTITIES.map(name => [name, new Map()]));
  tables.forEach((table, position) => {
    const { fields, rows, views, ...data } = table;
    if (state.data_tables.has(table.id)) throw new Error('数据表 ID 重复。');
    state.data_tables.set(table.id, { scope: '', id: table.id, position, data });
    for (const [name, items] of [['fields', fields], ['records', rows], ['views', views]]) {
      items.forEach((item, position) => {
        const key = JSON.stringify([table.id, item.id]);
        if (state[name].has(key)) throw new Error('数据表内存在重复的字段、记录或视图 ID。');
        state[name].set(key, { scope: table.id, id: item.id, position, data: item });
      });
    }
  });
  return { metadata, state };
}

function writeChanges(db, previous, next) {
  const before = previous ? entries(previous) : null;
  const after = entries(next);
  if (!before || !isDeepStrictEqual(before.metadata, after.metadata)) {
    db.prepare('UPDATE base SET data = ? WHERE singleton = 1').run(JSON.stringify(after.metadata));
  }
  for (const name of ENTITIES) {
    const prior = before?.state[name] ?? new Map();
    const current = after.state[name];
    const remove = db.prepare(`DELETE FROM ${name} WHERE scope = ? AND id = ?`);
    const upsert = db.prepare(`INSERT INTO ${name} (scope, id, position, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(scope, id) DO UPDATE SET position = excluded.position, data = excluded.data`);
    for (const [key, row] of prior) if (!current.has(key)) remove.run(row.scope, row.id);
    for (const [key, row] of current) {
      if (!isDeepStrictEqual(row, prior.get(key))) {
        upsert.run(row.scope, row.id, row.position, JSON.stringify(row.data));
      }
    }
  }
}

function readRoot(db, base) {
  const root = JSON.parse(base.data);
  const tables = new Map();
  for (const row of db.prepare('SELECT id, data FROM data_tables ORDER BY position').all()) {
    tables.set(row.id, { ...JSON.parse(row.data), fields: [], rows: [], views: [] });
  }
  for (const [name, prop] of [['fields', 'fields'], ['records', 'rows'], ['views', 'views']]) {
    for (const row of db.prepare(`SELECT scope, data FROM ${name} ORDER BY scope, position`).all()) {
      const table = tables.get(row.scope);
      if (!table) throw new Error('SQLite 文件存在不属于任何数据表的内容。');
      table[prop].push(JSON.parse(row.data));
    }
  }
  return { ...root, tables: [...tables.values()] };
}

function readDatabase(path) {
  const db = openDatabase(path, { readOnly: true });
  try {
    checkSchema(db);
    return transaction(db, () => {
      const base = db.prepare('SELECT token, data FROM base WHERE singleton = 1').get();
      return { root: readRoot(db, base), token: base.token };
    });
  } finally {
    db.close();
  }
}

function updateDatabase(path, token, before, after) {
  const db = openDatabase(path);
  try {
    checkSchema(db);
    return transaction(db, () => {
      const current = db.prepare('SELECT token FROM base WHERE singleton = 1').get();
      if (current.token !== token) {
        throw new Error('多维表格已在其他标签页或脚本中修改，当前编辑未覆盖。');
      }
      if (isDeepStrictEqual(before, after)) return token;
      writeChanges(db, before, after);
      const nextToken = randomUUID();
      db.prepare('UPDATE base SET token = ? WHERE singleton = 1').run(nextToken);
      return nextToken;
    }, true);
  } finally {
    db.close();
  }
}

function createDatabase(path, root) {
  fs.closeSync(fs.openSync(path, 'wx', 0o600));
  try {
    const db = openDatabase(path);
    try {
      db.exec('PRAGMA journal_mode = DELETE;');
      transaction(db, () => {
        db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION};
          CREATE TABLE base (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), token TEXT NOT NULL, data TEXT NOT NULL);`);
        for (const name of ENTITIES) {
          const scopeConstraint = name === 'data_tables'
            ? "UNIQUE(id), CHECK (scope = '')"
            : 'FOREIGN KEY(scope) REFERENCES data_tables(id) ON DELETE CASCADE';
          db.exec(`CREATE TABLE ${name} (
            scope TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(scope, id), ${scopeConstraint}
          ) WITHOUT ROWID;
          CREATE INDEX ${name}_ordered ON ${name}(scope, position);`);
        }
        db.prepare("INSERT INTO base VALUES (1, ?, '{}')").run(randomUUID());
        writeChanges(db, null, root);
      }, true);
    } finally {
      db.close();
    }
  } catch (error) {
    fs.rmSync(path, { force: true });
    throw error;
  }
}

async function createVaultDatabase(app, path, root) {
  if (!app.vault.adapter?.getFullPath) throw new Error('SQLite 需要可直接访问的桌面库目录。');
  const folder = await mkdtemp(join(tmpdir(), 'jbase-'));
  try {
    const file = join(folder, 'base.db');
    createDatabase(file, root);
    const bytes = await readFile(file);
    return await app.vault.createBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

module.exports = { sqlitePathFor, readDatabase, updateDatabase, createDatabase, createVaultDatabase };
