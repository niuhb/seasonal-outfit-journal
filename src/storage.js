import { changes, feelings, validDate } from './calendar.js';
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

export const getEntries = () => transact(records, 'readonly', store => store.getAll());
export const saveEntry = entry => transact(records, 'readwrite', store => store.put(entry));
export const deleteEntry = id => transact(records, 'readwrite', store => store.delete(id));
export const getCity = () => transact('settings', 'readonly', store => store.get('city'));
export const saveCity = city => transact('settings', 'readwrite', store => store.put(city, 'city'));

export async function backupFile() {
  const entries = await getEntries();
  const serialized = [];
  for (const entry of entries) {
    serialized.push({ ...entry, photo: entry.photo ? await fileDataURL(entry.photo) : null });
  }
  return new Blob([JSON.stringify({
    format: 'seasonal-outfit-journal', version: 1, exportedAt: new Date().toISOString(), entries: serialized,
  })], { type: 'application/json' });
}

const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const realTemperature = value => value == null || (Number.isFinite(value) && value >= -100 && value <= 100);

export function readBackup(data) {
  if (data?.format !== 'seasonal-outfit-journal' || data.version !== 1 || !Array.isArray(data.entries)) {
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
      || !realTemperature(entry.temperature) || !realTemperature(entry.low) || !realTemperature(entry.high)
      || !timestamp(entry.createdAt) || !timestamp(entry.updatedAt)) {
      throw new Error('备份包含无效的记录，未导入任何数据');
    }
    ids.add(entry.id);
    return {
      id: entry.id, date: entry.date, city: entry.city.trim(), note: entry.note.trim(),
      feeling: entry.feeling ?? '', change: entry.change ?? '', temperature: entry.temperature ?? null,
      low: entry.low ?? null, high: entry.high ?? null,
      source: ['current', 'dailyMean'].includes(entry.source) ? entry.source : 'manual',
      createdAt: new Date(entry.createdAt).toISOString(), updatedAt: new Date(entry.updatedAt).toISOString(),
      photo: entry.photo == null ? null : photoFromDataURL(entry.photo),
    };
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
