import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDistance, matchEntries, termAt } from '../src/calendar.js';
import { readBackup } from '../src/storage.js';

const entry = (id, date, temperature) => ({
  id, date, temperature, city: '上海', note: '薄外套', photo: null,
  createdAt: '2025-12-13T08:00:00Z', updatedAt: '2025-12-13T08:00:00Z',
});

test('calendar proximity beats temperature; temperature breaks date ties', () => {
  const entries = [
    entry('identical-temperature', '2025-12-12', 10),
    entry('no-temperature', '2025-12-13', null),
    entry('far-temperature', '2024-12-13', 24),
    entry('near-temperature', '2023-12-13', 11),
  ];
  const result = matchEntries(entries, { date: '2026-12-13', temperature: 10 });
  assert.deepEqual(result.map(row => row.entry.id), [
    'near-temperature', 'far-temperature', 'no-temperature', 'identical-temperature',
  ]);
});

test('date ranking wraps around new year and recognizes leap day', () => {
  assert.equal(calendarDistance('2026-01-01', '2025-12-31'), 1);
  assert.equal(calendarDistance('2028-02-29', '2024-02-29'), 0);
  assert.equal(calendarDistance('2028-02-29', '2026-03-01'), 1);
});

test('solar-term search uses the term for each record year', () => {
  assert.equal(termAt('2026-01-01'), '冬至');
  assert.equal(termAt('2026-12-13'), '大雪');
  const entries = [entry('summer', '2025-06-21', 20), entry('winter', '2025-12-13', 20)];
  assert.deepEqual(matchEntries(entries, { date: '2026-12-13', mode: 'term', term: '大雪' })
    .map(row => row.entry.id), ['winter']);
  assert.deepEqual(matchEntries(entries, { date: '2026-12-13', mode: 'month', month: 6 })
    .map(row => row.entry.id), ['summer']);
});

test('backup validation preserves zero degrees and rejects invalid dates and non-JPEG photos', () => {
  const data = { format: 'seasonal-outfit-journal', version: 1, entries: [entry('valid', '2025-12-13', 0)] };
  assert.equal(readBackup(data)[0].temperature, 0);
  assert.throws(() => readBackup({ ...data, entries: [entry('bad-date', '2025-02-29', 0)] }));
  data.entries[0].photo = 'data:text/html;base64,Zm9v';
  assert.throws(() => readBackup(data));
});
