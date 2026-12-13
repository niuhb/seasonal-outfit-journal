import { dateKey } from './calendar.js';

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
    }));
}

const forecast = 'https://api.open-meteo.com/v1/forecast';
const archive = 'https://archive-api.open-meteo.com/v1/archive';
const cache = new Map();

export function roundTemperature(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

export async function getWeather(city, date) {
  const today = dateKey();
  const key = [city.latitude, city.longitude, date].join('/');
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 15 * 60 * 1000) return cached.weather;

  const params = {
    latitude: city.latitude, longitude: city.longitude, timezone: 'auto',
    daily: 'temperature_2m_max,temperature_2m_min',
  };
  let data;
  if (date === today) {
    data = await getJson(forecast, { ...params, forecast_days: 1, current: 'temperature_2m' });
  } else {
    const age = (Date.parse(today) - Date.parse(date)) / 86_400_000;
    const endpoint = age <= 5 ? forecast : archive;
    const daily = `${params.daily},temperature_2m_mean`;
    data = await getJson(endpoint, { ...params, daily, start_date: date, end_date: date });
  }

  const index = data.daily?.time?.indexOf(date) ?? -1;
  const current = data.current?.time?.startsWith(date) ? data.current.temperature_2m : null;
  const weather = {
    temperature: roundTemperature(date === today ? current : data.daily?.temperature_2m_mean?.[index]),
    low: roundTemperature(data.daily?.temperature_2m_min?.[index]),
    high: roundTemperature(data.daily?.temperature_2m_max?.[index]),
    source: date === today ? 'current' : 'dailyMean',
  };
  if (weather.temperature == null) throw new Error('所选日期没有可用气温');
  cache.set(key, { at: Date.now(), weather });
  return weather;
}
