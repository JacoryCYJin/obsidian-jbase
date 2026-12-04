const assert = require('node:assert/strict');
const { orderedRows, groupRows } = require('../src/base/model');

const doc = {
  fields: [
    { id: 'priority', type: 'singleSelect', options: [{ id: 'T0' }, { id: 'T1' }] },
    { id: 'topic', type: 'multiSelect', universalOptionId: 'all', options: [{ id: 'all', name: '通用' }, { id: 'media', name: '媒体类' }] },
    { id: 'date', type: 'date' },
    { id: 'other', type: 'multiSelect', universalOptionId: 'any', options: [{ id: 'any', name: '通用' }, { id: 'specific', name: '特定' }] },
  ],
  rows: [
    { id: 'B', values: { priority: 'T0', topic: ['media'], date: '2026-12-03', other: ['specific'] } },
    { id: 'A', values: { priority: 'T1', topic: ['all'], date: '2026-12-03', other: ['specific'] } },
    { id: 'C', values: { priority: 'T0', topic: ['all'], date: '2026-12-03', other: ['specific'] } },
    { id: 'D', values: { priority: 'T1', topic: ['media'], date: '2026-12-02', other: ['specific'] } },
  ],
};
const rule = (field, direction = 'asc') => ({ field, direction });
const ids = rows => rows.map(row => row.id);
const order = (sorts, extra = {}) => orderedRows(doc, { sorts, ...extra });

assert.deepEqual(ids(order([rule('priority')])), ['B', 'C', 'A', 'D'], 'unselected topic must not override priority or break ties');
assert.deepEqual(ids(order([rule('priority', 'desc')])), ['A', 'D', 'B', 'C']);
assert.deepEqual(ids(order([])), ['B', 'A', 'C', 'D'], 'no sort must preserve source order');
assert.deepEqual(ids(order([], { rowOrder: ['D', 'C', 'A', 'B'] })), ['D', 'C', 'A', 'B'], 'manual order must not get universal rows pinned');
assert.deepEqual(ids(order([rule('topic')])), ['A', 'C', 'B', 'D'], 'only the sorted field may put universal first');
assert.deepEqual(ids(order([rule('topic', 'desc')])), ['B', 'D', 'A', 'C'], 'topic descending puts universal last');
assert.deepEqual(ids(order([rule('priority'), rule('topic')])), ['C', 'B', 'A', 'D'], 'topic may only order equal priorities');
assert.deepEqual(ids(order([rule('topic'), rule('priority')])), ['C', 'A', 'B', 'D'], 'sorting rules retain their configured precedence');
assert.deepEqual(ids(order([rule('priority'), rule('topic', 'desc')])), ['B', 'C', 'D', 'A']);
const grouped = groupRows(doc, order([rule('priority')]), 'date');
assert.deepEqual(ids(grouped.find(group => group.id === '2026-12-03').rows), ['B', 'C', 'A'], 'date grouping preserves priority order inside the group');
doc.rows[0].values.other = ['any'];
assert.deepEqual(ids(order([rule('topic')])), ['A', 'C', 'B', 'D'], 'a universal option on an unrelated field must not participate');
assert.equal(doc.fields[1].universalOptionId, 'all');
assert.deepEqual(doc.fields[1].options.map(option => option.id), ['all', 'media']);
console.log('PASS sorting scope, stable ties, no-sort/manual order, topic direction, rule precedence and date grouping');
