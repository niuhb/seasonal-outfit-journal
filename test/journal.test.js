import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDistance, findLastYearMemory, matchEntries, termAt } from '../src/calendar.js';
import { readBackup } from '../src/storage.js';

const entry = (id, date, low, high) => ({
  id, date, low, high, city: '上海', note: '薄外套', photo: null,
  createdAt: '2025-12-13T08:00:00Z', updatedAt: '2025-12-13T08:00:00Z',
});

test('calendar proximity beats temperature; both ends of the range break date ties', () => {
  const entries = [
    entry('identical-range', '2025-12-12', 0, 10),
    entry('no-range', '2025-12-13', null, null),
    entry('same-average', '2025-12-13', -4, 14),
    entry('near-range', '2024-12-13', 1, 12),
  ];
  const result = matchEntries(entries, { date: '2026-12-13', range: { low: 0, high: 10 } });
  assert.deepEqual(result.map(row => row.entry.id), [
    'near-range', 'same-average', 'no-range', 'identical-range',
  ]);
  assert.deepEqual(result[0].rangeGap, { low: 1, high: 2, total: 30 });
  assert.equal(result[2].rangeGap, null);
});

test('date ranking wraps around new year and recognizes leap day', () => {
  assert.equal(calendarDistance('2026-01-01', '2025-12-31'), 1);
  assert.equal(calendarDistance('2028-02-29', '2024-02-29'), 0);
  assert.equal(calendarDistance('2028-02-29', '2026-03-01'), 1);
});

test('solar-term search uses the term for each record year', () => {
  assert.equal(termAt('2026-01-01'), '冬至');
  assert.equal(termAt('2026-12-13'), '大雪');
  const entries = [entry('summer', '2025-06-21', 20, 25), entry('winter', '2025-12-13', 5, 10)];
  assert.deepEqual(matchEntries(entries, { date: '2026-12-13', mode: 'term', term: '大雪' })
    .map(row => row.entry.id), ['winter']);
  assert.deepEqual(matchEntries(entries, { date: '2026-12-13', mode: 'month', month: 6 })
    .map(row => row.entry.id), ['summer']);
});

test('existing backups retain archived single values without using them as daily extrema', () => {
  const data = { format: 'seasonal-outfit-journal', version: 1, entries: [
    { ...entry('with-range', '2025-12-13', 0, 8), temperature: 4, source: 'current' },
    { ...entry('single-value', '2025-12-13', null, null), temperature: 0, source: 'manual' },
  ] };
  const [withRange, single] = readBackup(data);
  assert.equal(withRange.low, 0);
  assert.equal(withRange.high, 8);
  assert.equal(withRange.source, 'forecast');
  assert.equal(single.low, null);
  assert.equal(single.high, null);
  assert.equal(single.legacyTemperature, 0);
  assert.equal('temperature' in single, false);
});

test('new backup validates paired extrema, dates, and photos', () => {
  const data = { format: 'seasonal-outfit-journal', version: 2 };
  const valid = entry('valid', '2025-12-13', 0, 0);
  assert.equal(readBackup({ ...data, entries: [valid] })[0].low, 0);
  for (const invalid of [
    { ...valid, date: '2025-02-29' },
    { ...valid, low: 1 },
    { ...valid, high: null },
    { ...valid, photo: 'data:text/html;base64,Zm9v' },
  ]) {
    assert.throws(() => readBackup({ ...data, entries: [invalid] }));
  }
});

test('opening recall uses only the preceding year and prefers the exact day', () => {
  const old = entry('two-years', '2024-12-13', 4, 8);
  const near = entry('near', '2025-12-14', 0, 8);
  const exact = entry('one-year', '2025-12-13', 2, 8);
  assert.equal(findLastYearMemory([old], '2026-12-13'), null);
  assert.deepEqual(findLastYearMemory([old, near, exact], '2026-12-13'), {
    date: '2025-12-13', gap: 0, exact: true, entries: [exact],
  });
});

test('opening recall searches up to seven days within the preceding calendar year', () => {
  const earlier = entry('earlier', '2024-12-30', 4, 8);
  const later = entry('later', '2025-01-07', 0, 8);
  const excluded = entry('eight-days', '2025-01-09', 2, 8);
  assert.equal(findLastYearMemory([earlier, later, excluded], '2026-01-01').date, '2025-01-07');
  assert.equal(findLastYearMemory([excluded], '2026-01-01'), null);
  assert.equal(findLastYearMemory([later], '2026-01-01').gap, 6);
  assert.equal(findLastYearMemory([entry('seven-days', '2025-01-08', 2, 8)], '2026-01-01').gap, 7);
});

test('February 29 uses February 28 as the previous-year search date', () => {
  const near = entry('leap-fallback', '2027-02-28', 1, 8);
  assert.deepEqual(findLastYearMemory([near], '2028-02-29'), {
    date: '2027-02-28', gap: 0, exact: false, entries: [near],
  });
});
