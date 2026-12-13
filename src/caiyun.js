import coordtransform from 'coordtransform';

export const validCaiyunToken = value => /^[A-Za-z0-9_-]{6,128}$/.test(value);

const frameContent = `
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://api.caiyunapp.com; base-uri 'none'; form-action 'none'">
<script>
  addEventListener('message', function (event) {
    if (event.source !== parent) return;
    const { token, longitude, latitude, date } = event.data;
    const parentOrigin = event.origin;
    function send(result) {
      parent.postMessage({ kind: 'caiyun-daily', result }, parentOrigin);
    }
    window.diaryCaiyunDaily = function (payload) {
      const daily = payload?.status === 'ok' ? payload.result?.daily?.temperature : null;
      const day = Array.isArray(daily) && daily.find(item => item?.date?.slice(0, 10) === date);
      send(day ? { low: day.min, high: day.max } : null);
    };
    const script = document.createElement('script');
    script.referrerPolicy = 'no-referrer';
    script.onerror = () => send(null);
    const query = new URLSearchParams({ dailysteps: 1, unit: 'metric', callback: 'diaryCaiyunDaily' });
    script.src = 'https://api.caiyunapp.com/v2.6/' + encodeURIComponent(token) + '/'
      + longitude + ',' + latitude + '/daily?' + query;
    document.head.append(script);
  }, { once: true });
</script>`;

function positionForCaiyun(city) {
  const mainland = city.countryCode ? city.countryCode === 'CN' : city.detail?.split(' · ').at(-1) === '中国';
  const coordinates = [city.longitude, city.latitude];
  return mainland ? coordtransform.wgs84togcj02(...coordinates) : coordinates;
}

export function getCaiyunDaily(city, date, token) {
  const [longitude, latitude] = positionForCaiyun(city);
  return new Promise((resolve, reject) => {
    // The JSONP script runs in an opaque origin without access to diary storage.
    const frame = document.createElement('iframe');
    frame.title = '彩云天气数据';
    frame.hidden = true;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.srcdoc = frameContent;
    const finish = result => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      frame.remove();
      if (result) resolve(result);
      else reject(new Error('彩云天气暂时无法查询'));
    };
    const receive = event => {
      if (event.source === frame.contentWindow && event.origin === 'null' && event.data?.kind === 'caiyun-daily') {
        finish(event.data.result);
      }
    };
    const timer = setTimeout(() => finish(null), 4_500);
    window.addEventListener('message', receive);
    frame.addEventListener('load', () => {
      frame.contentWindow.postMessage({
        token, date, longitude: longitude.toFixed(5), latitude: latitude.toFixed(5),
      }, '*');
    }, { once: true });
    document.body.append(frame);
  });
}
