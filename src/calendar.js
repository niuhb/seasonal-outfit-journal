import lunar from 'lunar-javascript';

const { Solar } = lunar;
const day = 86_400_000;
const terms = '小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至';
export const solarTerms = terms.split(' ');

export const feelings = ['偏冷', '刚好', '偏热'];
export const changes = ['加一层', '减一层', '换季'];

export function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const time = Date.parse(value);
  return year >= 1900 && year <= 2100 && Number.isFinite(time)
    && new Date(time).toISOString().slice(0, 10) === value;
}

const termCache = new Map();

export function termAt(date) {
  if (!termCache.has(date)) {
    const [year, month, day] = date.split('-').map(Number);
    const lunarDate = Solar.fromYmd(year, month, day).getLunar();
    termCache.set(date, lunarDate.getPrevJieQi(true).getName());
  }
  return termCache.get(date);
}

export function calendarDistance(first, second) {
  const a = Date.parse(`2000-${first.slice(5)}`);
  const b = Date.parse(`2000-${second.slice(5)}`);
  const gap = Math.abs(a - b) / day;
  return Math.min(gap, 366 - gap);
}

export function findLastYearMemory(entries, date) {
  const anniversary = `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
  const hasAnniversary = validDate(anniversary);
  const reference = hasAnniversary ? anniversary : `${anniversary.slice(0, 8)}28`;
  const referenceTime = Date.parse(reference);
  const year = anniversary.slice(0, 4);
  const nearest = entries.filter(entry => entry.date.startsWith(year)).map(entry => ({
    date: entry.date, gap: Math.abs(Date.parse(entry.date) - referenceTime) / day,
  })).filter(candidate => candidate.gap <= 7)
    .sort((a, b) => a.gap - b.gap || b.date.localeCompare(a.date))[0];
  if (!nearest) return null;
  return {
    ...nearest,
    exact: hasAnniversary && nearest.date === anniversary,
    entries: entries.filter(entry => entry.date === nearest.date)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  };
}

export function numberOrNull(value) {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function validTemperature(value) {
  return Number.isFinite(value) && value >= -100 && value <= 100;
}

export function validRange({ low, high }) {
  return validTemperature(low) && validTemperature(high) && low <= high;
}

function rangeDifference(reference, entry) {
  if (!validRange(reference) || !validRange(entry)) return null;
  const low = Math.round(Math.abs(entry.low - reference.low) * 10);
  const high = Math.round(Math.abs(entry.high - reference.high) * 10);
  return { low: low / 10, high: high / 10, total: low + high };
}

export function matchEntries(entries, { date, range, mode, month, term }) {
  const reference = range ?? {};
  return entries
    .filter(entry => mode !== 'month' || Number(entry.date.slice(5, 7)) === month)
    .filter(entry => mode !== 'term' || termAt(entry.date) === term)
    .map(entry => ({
      entry,
      dateGap: calendarDistance(date, entry.date),
      rangeGap: rangeDifference(reference, entry),
    }))
    .sort((a, b) => a.dateGap - b.dateGap
      || (a.rangeGap?.total ?? Infinity) - (b.rangeGap?.total ?? Infinity)
      || b.entry.date.localeCompare(a.entry.date)
      || b.entry.updatedAt.localeCompare(a.entry.updatedAt));
}

export function rangeLabel(range) {
  return validRange(range) ? `${range.low}° / ${range.high}°C` : '未记最低／最高气温';
}
