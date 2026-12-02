const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { homedir } = require('node:os');
const { join } = require('node:path');

const exec = promisify(execFile);
async function call(cliPath, configDir, args) {
  const path = [process.env.PATH, join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');
  const { stdout } = await exec(cliPath, args, { env: { ...process.env, PATH: path, LARKSUITE_CLI_CONFIG_DIR: configDir }, maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
  const value = JSON.parse(stdout);
  if (value.ok === false) throw new Error(value.error?.message || '飞书 CLI 读取失败。');
  return value;
}
async function verifyUser(cliPath, configDir) {
  const value = await call(cliPath, configDir, ['auth', 'status', '--verify']);
  const user = value.identities?.user;
  if (!user?.verified || user.tokenStatus !== 'valid') throw new Error(`飞书用户身份未通过验证（${user?.status || '未知状态'} / ${user?.tokenStatus || '未知令牌状态'}），请恢复已有授权后再导入。`);
}
async function paged(cliPath, configDir, command, key, baseToken, tableId, limit) {
  const items = []; let offset = 0, first = null;
  for (let page = 0; page < 10000; page++) {
    const args = ['base', `+${command}`, '--base-token', baseToken, '--limit', String(limit), '--offset', String(offset), '--as', 'user', '--format', 'json'];
    if (tableId) args.push('--table-id', tableId);
    const value = await call(cliPath, configDir, args), data = value.data || {}, rows = data[key] || [];
    if (!first) first = value;
    if (!Array.isArray(rows)) throw new Error(`飞书 ${command} 返回结构异常。`);
    items.push(...rows);
    const more = data.has_more === true || Number.isFinite(data.total) && items.length < data.total;
    if (!more) return { value: { ...first, data: { ...first.data, [key]: items, has_more: false, total: items.length } }, items };
    if (!rows.length) throw new Error(`飞书 ${command} 分页没有进展。`);
    offset += rows.length;
  }
  throw new Error(`飞书 ${command} 分页次数异常。`);
}
async function readRecords(cliPath, configDir, baseToken, tableId) {
  const rows = [], recordIds = []; let offset = 0, first = null;
  for (let page = 0; page < 10000; page++) {
    const value = await call(cliPath, configDir, ['base', '+record-list', '--base-token', baseToken, '--table-id', tableId, '--limit', '200', '--offset', String(offset), '--as', 'user', '--format', 'json']);
    const data = value.data || {}, batch = data.data || [], ids = data.record_id_list || [];
    if (!Array.isArray(batch) || batch.length !== ids.length) throw new Error('飞书记录分页的 ID 与内容数量不一致。');
    if (!first) first = value;
    if (batch.length && JSON.stringify(data.field_id_list) !== JSON.stringify(first.data.field_id_list)) throw new Error('飞书记录分页的字段顺序发生变化。');
    rows.push(...batch); recordIds.push(...ids);
    if (!data.has_more) return { ...first, data: { ...first.data, data: rows, record_id_list: recordIds, has_more: false } };
    if (!batch.length) throw new Error('飞书记录分页没有进展。');
    offset += batch.length;
  }
  throw new Error('飞书记录分页次数异常。');
}
async function readFieldDetails(cliPath, configDir, baseToken, tableId) {
  const value = await call(cliPath, configDir, ['api', 'GET', `/open-apis/bitable/v1/apps/${baseToken}/tables/${tableId}/fields`, '--as', 'user', '--format', 'json']);
  const data = value.data || {}, items = data.items || data.data?.items || [];
  if (data.has_more) throw new Error('主字段读取存在分页，当前导入需要继续核对。');
  return items;
}
async function readJDocTable(options) {
  const { cliPath, configDir, baseToken, tableId, onProgress } = options;
  if (!baseToken || !tableId) throw new Error('请填写 Base token 和数据表 ID。');
  await verifyUser(cliPath, configDir);
  onProgress?.('正在核对数据表…');
  const tables = await paged(cliPath, configDir, 'table-list', 'tables', baseToken, null, 100);
  const table = tables.items.find(item => item.id === tableId || item.name === tableId);
  if (!table) throw new Error('当前 Base 中找不到这张数据表。');
  onProgress?.('正在读取字段与视图…');
  const fields = await paged(cliPath, configDir, 'field-list', 'fields', baseToken, table.id, 200);
  const fieldDetails = await readFieldDetails(cliPath, configDir, baseToken, table.id);
  const primaryFieldId = fieldDetails.find(field => field.is_primary)?.field_id || '';
  const modifiedFormats = new Map(fieldDetails.filter(field => field.ui_type === 'ModifiedTime')
    .map(field => [field.field_id, field.property?.date_formatter]));
  const formattedFields = fields.items.map(field => modifiedFormats.has(field.id) ? {
    ...field, ui_type: 'ModifiedTime', date_formatter: modifiedFormats.get(field.id),
  } : field);
  const fieldSnapshot = { ...fields.value, data: { ...fields.value.data, fields: formattedFields } };
  const views = await paged(cliPath, configDir, 'view-list', 'views', baseToken, table.id, 200);
  onProgress?.('正在读取全部记录…');
  const records = await readRecords(cliPath, configDir, baseToken, table.id);
  return { snapshot: { fields: fieldSnapshot, views: views.value, records }, tableName: table.name, tableId: table.id, primaryFieldId };
}
module.exports = { readJDocTable, readRecords, verifyUser };
