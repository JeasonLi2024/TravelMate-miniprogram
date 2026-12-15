// ============================================
// Mock：weather 云函数（getForecast / searchCity）
// H5 演示数据：内置候选城市库 + 按城市名确定性生成 3 天预报
// ============================================
import dayjs from 'dayjs';
import type { Forecast, City } from '@/types';

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 500): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

// 演示城市库（含和风 LocationID 风格 id）
const CITIES: City[] = [
  { id: '101110101', name: '西安', province: '陕西省', country: '中国', lat: 34.26, lng: 108.94 },
  { id: '101290101', name: '大理', province: '云南省', country: '中国', lat: 25.61, lng: 100.27 },
  { id: '101230101', name: '厦门', province: '福建省', country: '中国', lat: 24.48, lng: 118.09 },
  { id: '101020100', name: '上海', province: '上海市', country: '中国', lat: 31.23, lng: 121.47 },
  { id: '101010100', name: '北京', province: '北京市', country: '中国', lat: 39.9, lng: 116.41 },
  { id: '101280101', name: '广州', province: '广东省', country: '中国', lat: 23.13, lng: 113.26 },
  { id: '101280601', name: '深圳', province: '广东省', country: '中国', lat: 22.54, lng: 114.06 },
  { id: '101200101', name: '武汉', province: '湖北省', country: '中国', lat: 30.59, lng: 114.31 },
  { id: '101210101', name: '杭州', province: '浙江省', country: '中国', lat: 30.27, lng: 120.16 },
  { id: '101270101', name: '成都', province: '四川省', country: '中国', lat: 30.66, lng: 104.07 },
  { id: '101250101', name: '长沙', province: '湖南省', country: '中国', lat: 28.23, lng: 112.94 },
  { id: '101090101', name: '石家庄', province: '河北省', country: '中国', lat: 38.04, lng: 114.51 },
  { id: '101130101', name: '乌鲁木齐', province: '新疆', country: '中国', lat: 43.83, lng: 87.62 },
  { id: '101160101', name: '西宁', province: '青海省', country: '中国', lat: 36.62, lng: 101.78 },
  { id: '101140101', name: '拉萨', province: '西藏', country: '中国', lat: 29.65, lng: 91.14 },
  { id: '101310100', name: '香港', province: '香港', country: '中国', lat: 22.32, lng: 114.17 },
  { id: '101190101', name: '南京', province: '江苏省', country: '中国', lat: 32.06, lng: 118.79 },
  { id: '101190401', name: '苏州', province: '江苏省', country: '中国', lat: 31.30, lng: 120.58 },
  { id: '101120201', name: '青岛', province: '山东省', country: '中国', lat: 36.07, lng: 120.38 },
  { id: '101040100', name: '重庆', province: '重庆市', country: '中国', lat: 29.56, lng: 106.55 },
  { id: '101271801', name: '康定', province: '四川省', country: '中国', lat: 30.05, lng: 101.96 },
  { id: '101270111', name: '都江堰', province: '四川省', country: '中国', lat: 30.99, lng: 103.65 },
  { id: '101230501', name: '泉州', province: '福建省', country: '中国', lat: 24.87, lng: 118.67 },
  { id: '101240801', name: '景德镇', province: '江西省', country: '中国', lat: 29.27, lng: 117.18 },
  { id: '101240301', name: '上饶', province: '江西省', country: '中国', lat: 28.45, lng: 117.94 },
  { id: '101050702', name: '漠河', province: '黑龙江省', country: '中国', lat: 52.97, lng: 122.54 },
  { id: '101130901', name: '喀什', province: '新疆', country: '中国', lat: 39.47, lng: 75.99 },
  { id: '101131001', name: '伊犁', province: '新疆', country: '中国', lat: 43.92, lng: 81.32 },
  { id: '101301301', name: '北海', province: '广西', country: '中国', lat: 21.48, lng: 109.12 },
  { id: '101131401', name: '阿勒泰', province: '新疆', country: '中国', lat: 47.84, lng: 88.14 },
  { id: '101081108', name: '兴安盟', province: '内蒙古', country: '中国', lat: 46.08, lng: 122.07 }
];

// 文案池：按名字哈希确定性挑选，保证同城市结果稳定
const WEATHER_POOL = [
  { text: '晴', icon: '100', base: 22 },
  { text: '多云', icon: '101', base: 20 },
  { text: '阴', icon: '104', base: 18 },
  { text: '小雨', icon: '305', base: 16 },
  { text: '阵雨', icon: '300', base: 19 },
  { text: '晴间多云', icon: '102', base: 21 }
];

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

function buildForecast(city: City): Forecast {
  const seed = hashName(city.name);
  const today = dayjs();
  const days = [0, 1, 2].map((offset) => {
    const dw = WEATHER_POOL[(seed + offset * 7) % WEATHER_POOL.length];
    const day = today.add(offset, 'day');
    return {
      date: day.format('YYYY-MM-DD'),
      text: dw.text,
      icon: dw.icon,
      tempMax: dw.base + (seed % 5),
      tempMin: dw.base - 8 + (seed % 3),
      windDir: offset % 2 === 0 ? '东南风' : '南风',
      windScale: 1 + ((seed + offset) % 4),
      humidity: 45 + ((seed + offset * 13) % 40),
      precip: dw.text.includes('雨') ? 2.5 : 0
    };
  });
  return {
    provider: 'qweather',
    city: { name: city.name, province: city.province, country: city.country },
    updatedAt: dayjs().toISOString(),
    days
  };
}

export default function weatherHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  if (action === 'getForecast') {
    const city = p.city as { name?: string; lat?: number; lng?: number };
    let target: City | undefined;
    if (typeof city?.lat === 'number' && typeof city?.lng === 'number') {
      // 就近取库内城市（演示用）
      target = [...CITIES].sort(
        (a, b) =>
          Math.hypot((a.lat || 0) - city.lat!, (a.lng || 0) - city.lng!) -
          Math.hypot((b.lat || 0) - city.lat!, (b.lng || 0) - city.lng!)
      )[0];
    } else if (city?.name) {
      target =
        CITIES.find((c) => c.name === city.name) ||
        CITIES.find((c) => city.name!.includes(c.name) || c.name.includes(city.name!));
    }
    if (!target) {
      return delay(Promise.reject(new Error(`城市未找到: ${city?.name}`)), 300);
    }
    return delay(buildForecast(target));
  }

  if (action === 'searchCity') {
    const keyword = String(p.keyword || '').trim();
    if (!keyword) return delay([]);
    const list = CITIES.filter(
      (c) => c.name.includes(keyword) || (c.province || '').includes(keyword)
    ).slice(0, 10);
    return delay(list);
  }

  return delay(Promise.reject(new Error(`mock weather 未知 action: ${action}`)), 200);
}
