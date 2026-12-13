import { changes, feelings, validDate, validRange, validTemperature } from './calendar.js';
import { fileDataURL, photoFromDataURL } from './photos.js';

const key = 'seasonal-outfit-journal-v1';
const records = 'records';
let opening;

function database() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(key, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(records, { keyPath: 'id' });
        request.result.createObjectStore('settings');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => {
      opening = null;
      throw error;
    });
  }
  return opening;
}

async function transact(name, mode, callback) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode);
    const result = callback(transaction.objectStore(name));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('保存或读取失败'));
  });
}

export async function getEntries() {
  const entries = await transact(records, 'readonly', store => store.getAll());
  return entries.map(normalizeStoredEntry);
}
export const saveEntry = entry => transact(records, 'readwrite', store => store.put(entry));
export const deleteEntry = id => transact(records, 'readwrite', store => store.delete(id));
export const getCity = () => transact('settings', 'readonly', store => store.get('city'));
export const saveCity = city => transact('settings', 'readwrite', store => store.put(city, 'city'));
export const getCaiyunToken = () => transact('settings', 'readonly', store => store.get('caiyunToken'));
export const saveCaiyunToken = token => transact('settings', 'readwrite',
  store => token ? store.put(token, 'caiyunToken') : store.delete('caiyunToken'));

export async function backupFile() {
  const entries = await getEntries();
  const serialized = [];
  for (const entry of entries) {
    serialized.push({ ...entry, photo: entry.photo ? await fileDataURL(entry.photo) : null });
  }
  return new Blob([JSON.stringify({
    format: 'seasonal-outfit-journal', version: 2, exportedAt: new Date().toISOString(), entries: serialized,
  })], { type: 'application/json' });
}

const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const optionalTemperature = value => value == null || validTemperature(value);

function normalizeStoredEntry({ temperature, low, high, source, ...entry }) {
  const hasRange = validRange({ low, high });
  const legacyTemperature = entry.legacyTemperature ?? temperature;
  if (validTemperature(legacyTemperature)) entry.legacyTemperature = legacyTemperature;
  return {
    ...entry,
    low: hasRange ? low : null, high: hasRange ? high : null,
    source: hasRange && ['current', 'forecast'].includes(source) ? 'forecast'
      : hasRange && ['dailyMean', 'past'].includes(source) ? 'past' : 'manual',
  };
}

export function readBackup(data) {
  if (data?.format !== 'seasonal-outfit-journal' || ![1, 2].includes(data.version) || !Array.isArray(data.entries)) {
    throw new Error('请选择由换季日记导出的备份文件');
  }
  const ids = new Set();
  return data.entries.map(entry => {
    if (!entry || typeof entry.id !== 'string' || !/^[a-zA-Z0-9-]{1,72}$/.test(entry.id)
      || ids.has(entry.id)
      || !validDate(entry.date) || typeof entry.city !== 'string' || !entry.city.trim() || entry.city.length > 90
      || typeof entry.note !== 'string' || entry.note.length > 2000
      || (!entry.note.trim() && !entry.photo)
      || (entry.feeling && !feelings.includes(entry.feeling)) || (entry.change && !changes.includes(entry.change))
      || !optionalTemperature(entry.temperature) || !optionalTemperature(entry.legacyTemperature)
      || !optionalTemperature(entry.low) || !optionalTemperature(entry.high)
      || (data.version === 2 && (entry.low != null || entry.high != null) && !validRange(entry))
      || !timestamp(entry.createdAt) || !timestamp(entry.updatedAt)) {
      throw new Error('备份包含无效的记录，未导入任何数据');
    }
    ids.add(entry.id);
    return normalizeStoredEntry({
      id: entry.id, date: entry.date, city: entry.city.trim(), note: entry.note.trim(),
      feeling: entry.feeling ?? '', change: entry.change ?? '',
      temperature: entry.temperature, legacyTemperature: entry.legacyTemperature,
      low: entry.low, high: entry.high, source: entry.source,
      provider: entry.provider === 'caiyun' ? entry.provider : undefined,
      createdAt: new Date(entry.createdAt).toISOString(), updatedAt: new Date(entry.updatedAt).toISOString(),
      photo: entry.photo == null ? null : photoFromDataURL(entry.photo),
    });
  });
}

export async function importBackup(file) {
  const entries = readBackup(JSON.parse(await file.text()));
  let updated = 0;
  let skipped = 0;
  await transact(records, 'readwrite', store => {
    for (const entry of entries) {
      const lookup = store.get(entry.id);
      lookup.onsuccess = () => {
        if (!lookup.result || entry.updatedAt > lookup.result.updatedAt) {
          store.put(entry);
          updated++;
        } else {
          skipped++;
        }
      };
    }
  });
  return { updated, skipped };
}
