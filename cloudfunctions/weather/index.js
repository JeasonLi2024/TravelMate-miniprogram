const https = require('https');
const zlib = require('zlib');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const cacheCol = db.collection('weathercache');

// ============ 配置（环境变量，Key 不入代码库） ============
// QWEATHER_API_KEY / QWEATHER_API_HOST：和风天气（专属 Host，勿用 devapi）
// QWEATHER_PROVIDERS：provider 优先级，逗号分隔，默认 'qweather'
const PROVIDER_ORDER = (process.env.QWEATHER_PROVIDERS || 'qweather')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 小时
const now = () => new Date().toISOString();

// ============ HTTP GET JSON（复用 ai 云函数封装口径） ============
function httpsGetJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { 'Accept-Encoding': 'gzip', ...headers },
        timeout: 10000
      },
      (res) => {
        // 用 Buffer 收集（和风返回 gzip 压缩体，字符串拼接会损坏二进制）
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            let buf = Buffer.concat(chunks);
            // gzip / deflate 自动解压
            if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
              buf = zlib.gunzipSync(buf);
            } else if (
              buf.length > 1 &&
              (buf[0] === 0x78 || buf[0] === 0x58) &&
              res.headers['content-encoding'] === 'deflate'
            ) {
              buf = zlib.inflateSync(buf);
            }
            resolve(JSON.parse(buf.toString('utf8')));
          } catch (e) {
            reject(new Error(`响应解析失败(HTTP ${res.statusCode}): ${e.message}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.end();
  });
}

// ============ 统一结构定义 ============
// Forecast: { provider, city: {name}, updatedAt, days: ForecastDay[] }
// ForecastDay: { date, text, icon, tempMax, tempMin, windDir, windScale, humidity, precip }
// City: { id, name, province, country, lat, lng }

// ============ Provider 适配器 ============
// 备源（caiyun / amapWeather）Key 到位后按同接口补实现即可生效
const providers = {
  qweather: {
    name: 'qweather',
    async getForecast(city) {
      const key = process.env.QWEATHER_API_KEY;
      const host = process.env.QWEATHER_API_HOST;
      if (!key || !host) throw new Error('和风天气未配置');
      const headers = { 'X-QW-Api-Key': key };

      // 1) 定位城市：有 lat/lng 走坐标查询，否则 GeoAPI 按名查
      let loc;
      if (typeof city.lat === 'number' && typeof city.lng === 'number') {
        loc = { id: `${city.lng.toFixed(2)},${city.lat.toFixed(2)}`, name: city.name || '当前坐标' };
      } else {
        if (!city.name) throw new Error('缺少城市名或坐标');
        const geo = await httpsGetJson(
          `https://${host}/geo/v2/city/lookup?location=${encodeURIComponent(city.name)}&number=1`,
          headers
        );
        if (geo.code !== '200' || !geo.location || !geo.location.length) {
          throw new Error(`城市未找到: ${city.name}`);
        }
        const g = geo.location[0];
        loc = { id: g.id, name: g.name, province: g.adm1, country: g.country };
      }

      // 2) 每日预报（3d 覆盖详情页「今/明 + 未来 3 天」需求）
      const daily = await httpsGetJson(
        `https://${host}/v7/weather/3d?location=${encodeURIComponent(loc.id)}`,
        headers
      );
      if (daily.code !== '200' || !daily.daily) {
        throw new Error(`预报查询失败: code=${daily.code}`);
      }
      return {
        provider: 'qweather',
        city: { name: loc.name, province: loc.province, country: loc.country },
        updatedAt: now(),
        days: daily.daily.map((d) => ({
          date: d.fxDate,
          text: d.textDay,
          icon: d.iconDay,
          tempMax: Number(d.tempMax),
          tempMin: Number(d.tempMin),
          windDir: d.windDirDay,
          windScale: d.windScaleDay,
          humidity: Number(d.humidity),
          precip: Number(d.precip)
        }))
      };
    },

    async searchCity(keyword) {
      const key = process.env.QWEATHER_API_KEY;
      const host = process.env.QWEATHER_API_HOST;
      if (!key || !host) throw new Error('和风天气未配置');
      const geo = await httpsGetJson(
        `https://${host}/geo/v2/city/lookup?location=${encodeURIComponent(keyword)}&number=10`,
        { 'X-QW-Api-Key': key }
      );
      if (geo.code !== '200' || !geo.location) return [];
      return geo.location.map((g) => ({
        id: g.id,
        name: g.name,
        province: g.adm1,
        country: g.country,
        lat: Number(g.lat),
        lng: Number(g.lon)
      }));
    }
  }

  // ---- 备源接口预留（按 WeatherProvider 接口实现即可加入 PROVIDER_ORDER） ----
  // caiyun: {
  //   name: 'caiyun',
  //   async getForecast(city) { ... 彩云天气 API，返回同 Forecast 结构 },
  //   async searchCity(keyword) { ... 返回同 City[] 结构 }
  // },
  // amapWeather: {
  //   name: 'amapWeather',
  //   async getForecast(city) { ... 高德 WebService 天气，返回同 Forecast 结构 },
  //   async searchCity(keyword) { ... 返回同 City[] 结构 }
  // }
};

// ============ 缓存（weathercache，3h TTL） ============
function buildCityKey(city) {
  if (typeof city.lat === 'number' && typeof city.lng === 'number') {
    return `${city.lat.toFixed(2)},${city.lng.toFixed(2)}`;
  }
  return String(city.name || '').trim().toLowerCase();
}

async function readCache(cityKey) {
  try {
    const res = await cacheCol.where({ cityKey }).limit(1).get();
    const doc = res.data && res.data[0];
    if (!doc) return null;
    if (Date.now() - new Date(doc.updatedAt).getTime() > CACHE_TTL_MS) return null;
    return doc.forecast;
  } catch (e) {
    return null; // 缓存读失败不影响主链路
  }
}

async function writeCache(cityKey, forecast) {
  try {
    const res = await cacheCol.where({ cityKey }).limit(1).get();
    const doc = res.data && res.data[0];
    if (doc) {
      await cacheCol.doc(doc._id).update({ data: { cityName: forecast.city.name, updatedAt: forecast.updatedAt, forecast } });
    } else {
      await cacheCol.add({ data: { cityKey, cityName: forecast.city.name, updatedAt: forecast.updatedAt, forecast } });
    }
  } catch (e) {
    // 缓存写失败不影响主链路
  }
}

// ============ 按序切换 provider ============
async function getForecastWithFallback(city) {
  const cityKey = buildCityKey(city);
  const cached = await readCache(cityKey);
  if (cached) return { ...cached, fromCache: true };

  const errors = [];
  for (const name of PROVIDER_ORDER) {
    const provider = providers[name];
    if (!provider) continue;
    try {
      const forecast = await provider.getForecast(city);
      await writeCache(cityKey, forecast);
      return forecast;
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(`全部天气源失败 [${errors.join('; ')}]`);
}

async function searchCityWithFallback(keyword) {
  const errors = [];
  for (const name of PROVIDER_ORDER) {
    const provider = providers[name];
    if (!provider || !provider.searchCity) continue;
    try {
      return await provider.searchCity(keyword);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(`城市搜索失败 [${errors.join('; ')}]`);
}

// ============ 入口 ============
exports.main = async (event) => {
  const { action, payload = {} } = event;
  try {
    if (action === 'getForecast') {
      const { city } = payload;
      if (!city || (typeof city.name !== 'string' && typeof city.lat !== 'number')) {
        throw new Error('缺少 city（name 或 lat/lng）');
      }
      const forecast = await getForecastWithFallback(city);
      return { code: 0, message: 'ok', data: forecast };
    }
    if (action === 'searchCity') {
      const keyword = String(payload.keyword || '').trim();
      if (!keyword) throw new Error('缺少 keyword');
      const cities = await searchCityWithFallback(keyword);
      return { code: 0, message: 'ok', data: cities };
    }
    throw new Error(`未知 action: ${action}`);
  } catch (e) {
    return { code: 1, message: e.message || '天气服务异常', data: null };
  }
};
