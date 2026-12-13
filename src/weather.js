import { getCaiyunDaily, validCaiyunToken } from './caiyun.js';
import { dateKey, validRange } from './calendar.js';

async function getJson(url, params) {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`, {
    signal: AbortSignal.timeout(9_000),
  });
  if (!response.ok) throw new Error('天气服务暂时无法连接');
  return response.json();
}

export async function findCities(query) {
  const name = query.replace(/市$/, '');
  const result = await getJson('https://geocoding-api.open-meteo.com/v1/search', {
    name, count: 8, language: 'zh',
  });
  return (result.results ?? []).filter(city => Number.isFinite(city.latitude) && Number.isFinite(city.longitude))
    .slice(0, 6).map(city => ({
      name: city.name,
      detail: [...new Set([city.admin1, city.country].filter(Boolean))].join(' · '),
      latitude: city.latitude,
      longitude: city.longitude,
      countryCode: city.country_code,
    }));
}

const forecast = 'https://api.open-meteo.com/v1/forecast';
const archive = 'https://archive-api.open-meteo.com/v1/archive';
const ttl = 15 * 60 * 1000;
let settings = { token: '', retryAt: 0, cache: new Map() };

export function setCaiyunToken(token = '') {
  settings = { token, retryAt: 0, cache: new Map() };
}

export const weatherProviderName = provider => provider === 'caiyun' ? '彩云天气' : 'Open-Meteo';

function roundTemperature(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function makeWeather(low, high, source, provider) {
  const weather = { low: roundTemperature(low), high: roundTemperature(high), source, provider };
  if (!validRange(weather)) throw new Error('所选日期没有可用的最低和最高气温');
  return weather;
}

async function fetchWeather(city, date, age, preferences) {
  if (age === 0 && validCaiyunToken(preferences.token) && Date.now() >= preferences.retryAt) {
    try {
      const { low, high } = await getCaiyunDaily(city, date, preferences.token);
      return makeWeather(low, high, 'forecast', 'caiyun');
    } catch {
      preferences.retryAt = Date.now() + ttl;
    }
  }

  const data = await getJson(age <= 5 ? forecast : archive, {
    latitude: city.latitude, longitude: city.longitude, timezone: 'auto',
    daily: 'temperature_2m_max,temperature_2m_min',
    start_date: date, end_date: date,
  });

  const index = data.daily?.time?.indexOf(date) ?? -1;
  return makeWeather(data.daily?.temperature_2m_min?.[index], data.daily?.temperature_2m_max?.[index],
    age === 0 ? 'forecast' : 'past', 'open-meteo');
}

export function getWeather(city, date) {
  const { cache } = settings;
  const key = [city.latitude, city.longitude, date].join('/');
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < ttl) return cached.weather;

  const age = (Date.parse(dateKey()) - Date.parse(date)) / 86_400_000;
  const weather = fetchWeather(city, date, age, settings).catch(error => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, { at: Date.now(), weather });
  return weather;
}
