import {
  createIcons, Archive, CalendarDays, Camera, ChevronRight, CloudSun, Download,
  ImagePlus, LockKeyhole, MapPin, NotebookPen, Plus, Search, Shirt, Thermometer, Upload, X,
} from 'lucide';
import {
  changes, dateKey, feelings, findLastYearMemory, matchEntries, numberOrNull, rangeLabel, solarTerms, termAt,
  validDate, validRange,
} from './calendar.js';
import { validCaiyunToken } from './caiyun.js';
import { compressPhoto } from './photos.js';
import {
  backupFile, deleteEntry, getCaiyunToken, getCity, getEntries, importBackup, saveCaiyunToken, saveCity, saveEntry,
} from './storage.js';
import { findCities, getWeather, setCaiyunToken, weatherProviderName } from './weather.js';
import './style.css';

const el = id => document.getElementById(id);
const icons = { Archive, CalendarDays, Camera, ChevronRight, CloudSun, Download, ImagePlus, LockKeyhole, MapPin, NotebookPen, Plus, Search, Shirt, Thermometer, Upload, X };
const paintIcons = () => createIcons({ icons, attrs: { 'aria-hidden': 'true' } });

const entryDialog = el('entry-dialog');
const memoryDialog = el('memory-dialog');
const entryForm = el('entry-form');
const field = name => entryForm.elements.namedItem(name);
const cityDialog = el('city-dialog');
const providerDialog = el('provider-dialog');
const providerForm = el('provider-form');
const providerStatus = el('provider-status');
const queryDate = el('query-date');
const queryLow = el('query-low');
const queryHigh = el('query-high');
const queryMonth = el('query-month');
const queryTerm = el('query-term');
const backupStatus = el('backup-status');
const importInput = el('backup-import');
const importButton = el('backup-import-open');
const entryStatus = el('entry-weather');
const fetchWeather = el('fetch-weather');
const entryTemplate = document.createElement('template');
entryTemplate.innerHTML = `
  <button class="record" type="button">
    <span><span class="record-date"></span><span class="record-city"></span></span>
    <span><span class="record-note"></span><span class="record-meta"></span></span>
    <span class="record-tail"><img class="record-photo" alt="" loading="lazy" hidden><i class="record-arrow" data-lucide="chevron-right"></i></span>
  </button>`;

let today = dateKey();
let entries = [];
let currentCity;
let todayWeather;
let caiyunConfigured = false;
let mode = 'season';
let queryAuto = true;
let draft;
let homeRequest = 0;
let cityRequest = 0;
let toastTimer;
let previewURL;
let resultsURLs = [];
let memoryURLs = [];
let channel;
let databaseMessage = '';

const hasCoordinates = city => Number.isFinite(city?.latitude) && Number.isFinite(city?.longitude);

try { channel = new BroadcastChannel('seasonal-outfit-journal'); } catch { /* Single-tab use is still available. */ }

function addOptions(select, values) {
  for (const [value, title] of values) select.add(new Option(title, value));
}

addOptions(queryMonth, Array.from({ length: 12 }, (_, index) => [index + 1, `${index + 1} 月`]));
addOptions(queryTerm, solarTerms.map(term => [term, term]));

function showToast(message) {
  const toast = el('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3_500);
}

function updateToday() {
  const date = new Date(`${today}T12:00:00`);
  const local = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(date);
  el('today-kicker').textContent = `${local} · ${termAt(today)}`;
  field('date').max = today;
}

function syncQueryDate() {
  if (!validDate(queryDate.value)) return;
  queryMonth.value = String(Number(queryDate.value.slice(5, 7)));
  queryTerm.value = termAt(queryDate.value);
  if (queryAuto) fillQueryRange(queryDate.value === today ? todayWeather : null);
  renderResults();
}

queryDate.value = today;
updateToday();

function fillQueryRange(range) {
  queryLow.value = range?.low ?? '';
  queryHigh.value = range?.high ?? '';
}

function updateWeatherAttribution(provider) {
  const attribution = el('weather-attribution');
  attribution.textContent = `数据来自 ${weatherProviderName(provider)}`;
  attribution.href = provider === 'caiyun' ? 'https://www.caiyunapp.com/' : 'https://open-meteo.com/';
}

async function refreshWeather() {
  const request = ++homeRequest;
  const status = el('weather-status');
  el('weather-low').textContent = '—';
  el('weather-high').textContent = '—';
  todayWeather = null;
  updateWeatherAttribution();
  el('city-open').querySelector('span').textContent = currentCity?.name ?? '选择城市';
  if (queryAuto) fillQueryRange(null);
  status.textContent = hasCoordinates(currentCity) ? '正在查询…'
    : currentCity ? '搜索并选中城市可查气温' : '选好城市后自动查询';
  renderResults();
  if (!hasCoordinates(currentCity)) return;
  try {
    const weather = await getWeather(currentCity, today);
    if (request !== homeRequest) return;
    todayWeather = weather;
    el('weather-low').textContent = weather.low;
    el('weather-high').textContent = weather.high;
    status.textContent = `当日预报 · ${weatherProviderName(weather.provider)}`;
    updateWeatherAttribution(weather.provider);
  } catch {
    if (request !== homeRequest) return;
    status.textContent = '气温未获取，可手动填写';
  }
  if (queryAuto && queryDate.value === today) fillQueryRange(todayWeather);
  renderResults();
}

function renderResults() {
  const results = el('results');
  const status = el('results-status');
  for (const url of resultsURLs) URL.revokeObjectURL(url);
  resultsURLs = [];
  results.replaceChildren();
  el('entry-count').textContent = `${entries.length} 条记录`;
  if (!validDate(queryDate.value)) {
    status.textContent = '请选择有效的参考日期';
    return;
  }
  const range = { low: numberOrNull(queryLow.value), high: numberOrNull(queryHigh.value) };
  const comparableRange = queryLow.validity.valid && queryHigh.validity.valid && validRange(range);
  const matches = matchEntries(entries, {
    date: queryDate.value, range: comparableRange ? range : null,
    mode, month: Number(queryMonth.value), term: queryTerm.value,
  });
  const hasQueryValues = queryLow.value || queryHigh.value || queryLow.validity.badInput || queryHigh.validity.badInput;
  status.textContent = databaseMessage || (hasQueryValues && !comparableRange
    ? '填写有效的最低和最高气温，且最低不高于最高，即可按气温比较。'
    : entries.length ? `${matches.length} 条符合条件` : '');
  if (!matches.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.innerHTML = `<span class="empty-icon"><i data-lucide="notebook-pen"></i></span><h3></h3><p></p>`;
    empty.querySelector('h3').textContent = entries.length ? '这段时间还没有记录' : '还没有穿衣记录';
    empty.querySelector('p').textContent = entries.length
      ? '可以更换月份或节气，也可以用「按日期」查看全部记录。'
      : '下一次加衣或减衣时，记下穿了什么、感觉怎么样。';
    results.append(empty);
    paintIcons();
    return;
  }
  const rows = document.createDocumentFragment();
  for (const { entry, dateGap, rangeGap } of matches) {
    const row = entryTemplate.content.firstElementChild.cloneNode(true);
    row.querySelector('.record-date').textContent = entry.date;
    row.querySelector('.record-city').textContent = `${entry.city} · ${termAt(entry.date)}`;
    row.querySelector('.record-note').textContent = entry.note || '照片记录';
    const dateLabel = dateGap === 0 ? '同月同日' : `相差 ${dateGap} 天`;
    row.querySelector('.record-meta').textContent = [
      rangeLabel(entry), entry.feeling, entry.change, dateLabel,
      rangeGap ? `低温差 ${rangeGap.low}°，高温差 ${rangeGap.high}°` : '',
    ].filter(Boolean).join(' · ');
    if (entry.photo) {
      const photo = row.querySelector('.record-photo');
      const url = URL.createObjectURL(entry.photo);
      resultsURLs.push(url);
      photo.src = url;
      photo.hidden = false;
    }
    row.addEventListener('click', () => openEntry(entry));
    rows.append(row);
  }
  results.append(rows);
  paintIcons();
}

async function refreshEntries() {
  try {
    entries = await getEntries();
    databaseMessage = '';
  } catch {
    databaseMessage = '设备存储暂时不可用，请在普通浏览窗口重新打开。';
  }
  renderResults();
}

function showLastYearMemory() {
  if (document.querySelector('dialog[open]')) return;
  const memory = findLastYearMemory(entries, today);
  if (!memory) return;
  el('memory-title').textContent = memory.exact ? '去年今天' : '去年同期';
  el('memory-date').textContent = [
    memory.date, memory.gap ? `距去年同日 ${memory.gap} 天` : '',
  ].filter(Boolean).join(' · ');
  const list = el('memory-entries');
  for (const entry of memory.entries) {
    const card = document.createElement('article');
    card.className = 'memory-entry';
    const temperatures = document.createElement('p');
    temperatures.className = 'memory-weather';
    temperatures.textContent = validRange(entry) ? `最低 ${entry.low}°C · 最高 ${entry.high}°C` : rangeLabel(entry);
    const meta = document.createElement('p');
    meta.className = 'memory-meta';
    meta.textContent = [entry.city, entry.feeling, entry.change].filter(Boolean).join(' · ');
    card.append(temperatures, meta);
    if (entry.note) {
      const note = document.createElement('p');
      note.textContent = entry.note;
      card.append(note);
    }
    if (entry.photo) {
      const photo = new Image();
      photo.src = URL.createObjectURL(entry.photo);
      photo.alt = '那天的穿衣照片';
      memoryURLs.push(photo.src);
      card.append(photo);
    }
    list.append(card);
  }
  memoryDialog.showModal();
}

memoryDialog.addEventListener('close', () => {
  for (const url of memoryURLs) URL.revokeObjectURL(url);
  memoryURLs = [];
  el('memory-entries').replaceChildren();
});

function notifyRecordsChanged() {
  channel?.postMessage('records-changed');
}

function createChoices(key, options) {
  const root = el(`${key}-options`);
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'choice';
    button.textContent = option;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      draft[key] = draft[key] === option ? '' : option;
      renderChoices(key);
    });
    root.append(button);
  }
}

function renderChoices(key) {
  for (const button of el(`${key}-options`).children) {
    button.setAttribute('aria-pressed', String(button.textContent === draft[key]));
  }
}

function showPhoto() {
  if (previewURL) URL.revokeObjectURL(previewURL);
  const img = el('entry-photo');
  previewURL = draft?.photo ? URL.createObjectURL(draft.photo) : undefined;
  if (previewURL) img.src = previewURL;
  else img.removeAttribute('src');
  el('photo-preview').hidden = !previewURL;
  el('photo-actions').hidden = Boolean(previewURL);
}

function errorText(message = '') {
  el('entry-error').textContent = message;
  el('entry-error').hidden = !message;
}

function setEntryWeather(weather) {
  draft.weather = weather;
  if (weather) {
    field('low').value = weather.low;
    field('high').value = weather.high;
  }
  entryStatus.textContent = weather ? `${weather.source === 'forecast'
    ? '当日最低和最高气温预报'
    : '历史天气中的最低和最高气温'} · 数据来自 ${weatherProviderName(weather.provider)}`
    : '可一起手填最低和最高气温，也可以先留空。';
}

function openEntry(entry) {
  if (entryDialog.open) return;
  entryForm.reset();
  draft = { entry, change: entry?.change ?? '', feeling: entry?.feeling ?? '', photo: entry?.photo, request: 0 };
  field('date').value = entry?.date ?? today;
  field('city').value = entry?.city ?? currentCity?.name ?? '';
  field('low').value = entry?.low ?? '';
  field('high').value = entry?.high ?? '';
  field('note').value = entry?.note ?? '';
  el('entry-title').textContent = entry ? '查看与编辑' : '记一笔';
  el('entry-delete').hidden = !entry;
  el('entry-cities').hidden = true;
  el('entry-save').disabled = false;
  fetchWeather.disabled = false;
  errorText();
  renderChoices('feeling');
  renderChoices('change');
  showPhoto();
  const autoWeather = entry && validRange(entry) && entry.source !== 'manual' ? entry : (!entry ? todayWeather : null);
  setEntryWeather(autoWeather);
  entryDialog.showModal();
  if (!entry && hasCoordinates(currentCity) && !todayWeather) loadEntryWeather(currentCity);
}

function resetEntryWeather({ clearAutofill = false } = {}) {
  if (clearAutofill && draft.weather) {
    field('low').value = '';
    field('high').value = '';
  }
  draft.request++;
  el('entry-cities').hidden = true;
  fetchWeather.disabled = false;
  setEntryWeather(null);
}

async function loadEntryWeather(city) {
  const date = field('date').value;
  const original = draft;
  const request = ++original.request;
  if (!validDate(date) || !field('date').validity.valid) {
    entryStatus.textContent = '请先填写有效的记录日期';
    return;
  }
  const isCurrent = () => entryDialog.open && draft === original && draft.request === request;
  fetchWeather.disabled = true;
  entryStatus.textContent = '正在查询气温…';
  try {
    const weather = await getWeather(city, date);
    if (isCurrent()) setEntryWeather(weather);
  } catch {
    if (isCurrent()) entryStatus.textContent = '未能获取这一天的最低和最高气温，可以手动填写。';
  } finally {
    if (isCurrent()) fetchWeather.disabled = false;
  }
}

function showCityResults(root, cities, choose) {
  root.replaceChildren();
  for (const city of cities) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-outline city-result';
    button.append(document.createTextNode(city.name));
    const detail = document.createElement('span');
    detail.textContent = city.detail;
    button.append(detail);
    button.addEventListener('click', () => choose(city));
    root.append(button);
  }
  root.hidden = cities.length === 0;
}

fetchWeather.addEventListener('click', async () => {
  const name = field('city').value.trim();
  if (!name) {
    field('city').focus();
    entryStatus.textContent = '先填写城市，再查气温。';
    return;
  }
  const known = [draft.city, currentCity].find(city => city?.name === name && hasCoordinates(city));
  if (known) {
    loadEntryWeather(known);
    return;
  }
  const original = draft;
  const request = ++original.request;
  const isCurrent = () => entryDialog.open && draft === original && draft.request === request;
  fetchWeather.disabled = true;
  entryStatus.textContent = '正在搜索城市…';
  try {
    const cities = await findCities(name);
    if (!isCurrent()) return;
    entryStatus.textContent = cities.length ? '选择一个城市来查询气温。' : '没找到这座城市，可以调整名称或手填气温。';
    showCityResults(el('entry-cities'), cities, city => {
      draft.city = city;
      field('city').value = city.name;
      el('entry-cities').hidden = true;
      loadEntryWeather(city);
    });
  } catch {
    if (isCurrent()) entryStatus.textContent = '城市查询暂时不可用，可以手动填写。';
  } finally {
    if (isCurrent()) fetchWeather.disabled = false;
  }
});

async function chooseCurrentCity(city) {
  const status = el('city-status');
  status.textContent = '正在保存城市…';
  try {
    await saveCity(city);
    currentCity = city;
    cityDialog.close();
    refreshWeather();
  } catch {
    status.textContent = '无法保存城市。可在每笔记录里手动填写。';
  }
}

el('city-manual').addEventListener('click', () => {
  const input = el('city-form').elements.namedItem('city');
  const name = input.value.trim();
  if (!name) {
    input.focus();
    el('city-status').textContent = '请输入你要保存的城市名。';
    return;
  }
  cityRequest++;
  chooseCurrentCity(currentCity?.name === name ? currentCity : { name });
});

el('city-form').addEventListener('submit', async event => {
  event.preventDefault();
  const name = event.currentTarget.elements.namedItem('city').value.trim();
  if (!name) return;
  const request = ++cityRequest;
  const status = el('city-status');
  el('city-results').replaceChildren();
  status.textContent = '正在搜索…';
  try {
    const cities = await findCities(name);
    if (!cityDialog.open || request !== cityRequest) return;
    status.textContent = cities.length ? '请选择你的城市。' : '没找到这座城市，可以试试其他写法。';
    showCityResults(el('city-results'), cities, chooseCurrentCity);
  } catch {
    if (request === cityRequest && cityDialog.open) status.textContent = '网络或天气服务不可用，可在记录里手填城市和温度。';
  }
});

el('city-open').addEventListener('click', () => {
  cityRequest++;
  el('city-form').elements.namedItem('city').value = currentCity?.name ?? '';
  el('city-results').replaceChildren();
  el('city-status').textContent = '之后记一笔时，会默认用这座城市。';
  cityDialog.showModal();
});

for (const name of ['date', 'city']) {
  field(name).addEventListener('input', () => resetEntryWeather({ clearAutofill: true }));
}
for (const name of ['low', 'high']) {
  field(name).addEventListener('input', () => resetEntryWeather());
}

async function selectPhoto(event) {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (!file) return;
  const currentDraft = draft;
  const pending = Symbol();
  currentDraft.pendingPhoto = pending;
  el('entry-save').disabled = true;
  errorText();
  try {
    const photo = await compressPhoto(file);
    if (draft === currentDraft && draft.pendingPhoto === pending) {
      draft.photo = photo;
      showPhoto();
    }
  } catch {
    if (draft === currentDraft && draft.pendingPhoto === pending) {
      errorText('这张照片未能读取，请试试 JPEG、PNG 或另拍一张。');
    }
  } finally {
    if (draft === currentDraft && draft.pendingPhoto === pending) {
      draft.pendingPhoto = null;
      el('entry-save').disabled = false;
    }
  }
}

el('photo-file').addEventListener('change', selectPhoto);
el('photo-camera').addEventListener('change', selectPhoto);
el('photo-remove').addEventListener('click', () => {
  draft.photo = null;
  showPhoto();
});

entryForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (draft.pendingPhoto || draft.saving) return;
  const note = field('note').value.trim();
  const city = field('city').value.trim();
  if (!city || (!note && !draft.photo)) {
    errorText(city ? '写下穿了什么，或添加一张照片。' : '请填写城市。');
    return;
  }
  const active = draft;
  const now = new Date().toISOString();
  const low = numberOrNull(field('low').value);
  const high = numberOrNull(field('high').value);
  if ((low != null || high != null) && !validRange({ low, high })) {
    errorText('请同时填写最低和最高气温，且最低气温不能高于最高气温。');
    (low == null ? field('low') : field('high')).focus();
    return;
  }
  const saved = {
    id: active.entry?.id ?? (crypto.randomUUID?.() ?? `record-${now.replace(/\D/g, '')}-${Math.random().toString(36).slice(2)}`),
    city, date: field('date').value, note, low, high, feeling: active.feeling, change: active.change,
    source: active.weather?.source ?? 'manual',
    photo: active.photo ?? null, createdAt: active.entry?.createdAt ?? now, updatedAt: now,
  };
  if (active.weather?.provider === 'caiyun') saved.provider = 'caiyun';
  if (active.entry?.legacyTemperature != null) saved.legacyTemperature = active.entry.legacyTemperature;
  active.saving = true;
  el('entry-save').disabled = true;
  try {
    await saveEntry(saved);
    if (draft === active) entryDialog.close();
    await refreshEntries();
    notifyRecordsChanged();
    navigator.storage?.persist?.().catch(() => {});
    showToast('已保存到此设备');
  } catch {
    if (draft === active) errorText('没有保存成功。请检查设备可用储存空间后重试。');
  } finally {
    if (draft === active) {
      active.saving = false;
      el('entry-save').disabled = false;
    }
  }
});

el('entry-delete').addEventListener('click', async () => {
  if (draft.saving || !draft.entry || !window.confirm('删除这条穿衣记录和照片？')) return;
  const active = draft;
  active.saving = true;
  try {
    await deleteEntry(active.entry.id);
    if (draft === active) entryDialog.close();
    await refreshEntries();
    notifyRecordsChanged();
    showToast('已删除这条记录');
  } catch {
    if (draft === active) errorText('删除未完成，请再试一次。');
  } finally {
    active.saving = false;
  }
});

entryDialog.addEventListener('close', () => {
  if (entryDialog.open) return;
  draft = null;
  showPhoto();
});

for (const button of document.querySelectorAll('.add-entry')) button.addEventListener('click', () => openEntry());
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
for (const button of document.querySelectorAll('.mode')) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    for (const option of document.querySelectorAll('.mode')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
    el('month-field').hidden = mode !== 'month';
    el('term-field').hidden = mode !== 'term';
    renderResults();
  });
}

queryDate.addEventListener('change', syncQueryDate);
for (const input of [queryLow, queryHigh]) {
  input.addEventListener('input', () => {
    queryAuto = false;
    renderResults();
  });
}
queryMonth.addEventListener('change', renderResults);
queryTerm.addEventListener('change', renderResults);

function applyCaiyunToken(token = '') {
  caiyunConfigured = validCaiyunToken(token);
  setCaiyunToken(caiyunConfigured ? token : '');
}

el('provider-open').addEventListener('click', () => {
  providerForm.reset();
  el('provider-remove').hidden = !caiyunConfigured;
  providerStatus.textContent = caiyunConfigured
    ? `已设置彩云优先。${todayWeather ? `今日实际来源为 ${weatherProviderName(todayWeather.provider)}。` : ''}`
    : '当前使用 Open-Meteo。';
  providerDialog.showModal();
});

async function changeCaiyunToken(token) {
  const buttons = providerForm.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  try {
    await saveCaiyunToken(token);
    applyCaiyunToken(token);
    providerForm.reset();
    providerDialog.close();
    refreshWeather();
    showToast(token ? '已保存设置，查询当天气温时优先用彩云天气' : '已改用 Open-Meteo');
  } catch {
    providerStatus.textContent = '设备存储暂时不可用，未能保存设置。';
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

providerForm.addEventListener('submit', event => {
  event.preventDefault();
  const token = providerForm.elements.namedItem('token').value.trim();
  if (!validCaiyunToken(token)) {
    providerStatus.textContent = '请粘贴彩云开放平台的 Token。';
    return;
  }
  changeCaiyunToken(token);
});

el('provider-remove').addEventListener('click', () => changeCaiyunToken(''));

el('backup-open').addEventListener('click', () => el('backup-dialog').showModal());
el('backup-export').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const blob = await backupFile();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `换季日记-备份-${dateKey()}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    backupStatus.textContent = '已准备好备份文件，请确认文件已下载或保存。';
  } catch {
    backupStatus.textContent = '导出没有完成，请重试。';
  } finally {
    button.disabled = false;
  }
});

importButton.addEventListener('click', () => importInput.click());
importInput.addEventListener('change', async () => {
  const file = importInput.files?.[0];
  if (!file || importButton.disabled) return;
  importButton.disabled = true;
  backupStatus.textContent = '正在读取备份…';
  try {
    const { updated, skipped } = await importBackup(file, count => {
      backupStatus.textContent = `已读取 ${count} 条，正在保存到此设备…`;
    });
    backupStatus.textContent = `导入完成：新增或更新 ${updated} 条，跳过 ${skipped} 条已有记录。`;
    await refreshEntries();
    notifyRecordsChanged();
    navigator.storage?.persist?.().catch(() => {});
  } catch (error) {
    backupStatus.textContent = error instanceof SyntaxError
      ? '备份文件无法读取，请选择换季日记导出的 JSON 文件。' : error.message || '导入没有完成。';
  } finally {
    importInput.value = '';
    importButton.disabled = false;
  }
});

async function initialize() {
  createChoices('feeling', feelings);
  createChoices('change', changes);
  syncQueryDate();
  paintIcons();
  refreshEntries().then(showLastYearMemory);
  try {
    const [city, token] = await Promise.all([getCity(), getCaiyunToken()]);
    currentCity = city;
    applyCaiyunToken(token);
  } catch { /* The form still accepts typed cities. */ }
  refreshWeather();
}

channel?.addEventListener('message', refreshEntries);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const now = dateKey();
  if (now !== today) {
    if (queryDate.value === today) queryDate.value = now;
    today = now;
    updateToday();
    syncQueryDate();
    refreshEntries().then(showLastYearMemory);
    refreshWeather();
  } else {
    showLastYearMemory();
  }
});

initialize();
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const url = new URL('./sw.js', document.baseURI);
  navigator.serviceWorker.register(url, { updateViaCache: 'none' }).catch(() => {});
}
