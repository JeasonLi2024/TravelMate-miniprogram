/**
 * 离线行程包（R5 §6.5 / T24）：行程详情、时间轴、地图三页的本地缓存兜底。
 *
 * - getTrip 成功后写入 Storage：key `offline:trip:{tripId}`，版本 = trip.updatedAt，总体积 ≤1MB；
 * - 超出 1MB 时逐级丢弃大字段重试：bookings.photos → votes → 行程项头像类字段；
 * - 无网络或请求失败时读缓存兜底，页面顶部展示「离线数据 · N 分钟前」；
 * - 恢复网络后正常加载即覆盖缓存（版本随之更新，即为自动刷新，无额外 UI）；
 * - reviews / checkins 等时效性内容不入包，保持网络加载。
 *
 * 读写全部走 Taro.* 存储接口（H5 由 Taro 映射到 localStorage，双端同样生效）。
 */
import Taro from '@tarojs/taro';
import type { Trip, Vote, ItineraryItem } from '@/types';
import type { BookingRow } from '@/components/BookingCard';

const CACHE_PREFIX = 'offline:trip:';
/** 单条缓存体积上限（JSON 字符串长度） */
const MAX_JSON_LENGTH = 1024 * 1024;

/** 每页实际渲染的行程数据（votes / bookings 仅在页面加载并渲染时传入） */
export interface TripCacheData {
  trip: Trip;
  itineraries?: ItineraryItem[];
  votes?: Vote[];
  bookings?: BookingRow[];
}

/** Storage 中的缓存条目：version 用于版本比对，cachedAt 用于「N 分钟前」 */
export interface TripCacheEntry {
  version: string;
  cachedAt: number;
  data: TripCacheData;
}

export const tripCacheKey = (tripId: string): string => `${CACHE_PREFIX}${tripId}`;

/** undefined 字段不会进入 JSON 输出，直接置空即视为丢弃 */
const dropBookingPhotos = (bookings?: BookingRow[]): BookingRow[] | undefined =>
  bookings?.map((b) => ({ ...b, photos: undefined }));

const dropItineraryAvatars = (itineraries?: ItineraryItem[]): ItineraryItem[] | undefined =>
  itineraries?.map((it) => ({ ...it, checkedInAvatars: undefined }));

/**
 * 写入行程缓存（同步；写失败 / 超限全部静默，不影响页面主流程）。
 * 版本取 trip.updatedAt；超 1MB 时按「booking 照片 → 投票 → 行程项头像类字段」逐级瘦身重试，
 * 仍超限则放弃本次写入（不打断业务）。
 */
export const saveTripCache = (tripId: string, payload: TripCacheData): void => {
  if (!tripId || !payload?.trip?._id) return;
  const key = tripCacheKey(tripId);
  const version = payload.trip.updatedAt || '';
  try {
    let data: TripCacheData = payload;
    // 每轮重新取 Date.now()，最终落盘的就是参与体积检查的那份
    for (let step = 0; step < 4; step++) {
      const entry: TripCacheEntry = { version, cachedAt: Date.now(), data };
      if (JSON.stringify(entry).length <= MAX_JSON_LENGTH) {
        Taro.setStorageSync(key, entry);
        return;
      }
      if (step === 0) data = { ...data, bookings: dropBookingPhotos(data.bookings) };
      else if (step === 1) data = { ...data, votes: undefined };
      else if (step === 2) data = { ...data, itineraries: dropItineraryAvatars(data.itineraries) };
      // step 3：已到瘦身尽头仍超限 → 放弃写入
    }
    console.error('[offlineCache.save] trip cache exceeds 1MB after trimming, skipped:', tripId);
  } catch (e) {
    console.error('[offlineCache.save]', e);
  }
};

/**
 * 读取行程缓存；结构损坏时清掉脏数据并返回 null（按无缓存处理）。
 */
export const readTripCache = (tripId: string): TripCacheEntry | null => {
  if (!tripId) return null;
  const key = tripCacheKey(tripId);
  try {
    const entry = Taro.getStorageSync(key) as TripCacheEntry | string | undefined;
    // 无缓存（H5/小程序缺 key 均返回空串一类）
    if (!entry || typeof entry !== 'object') return null;
    if (!entry.data?.trip?._id || typeof entry.cachedAt !== 'number') {
      // 结构损坏：清掉脏数据，避免每次都走坏读
      Taro.removeStorageSync(key);
      return null;
    }
    return entry;
  } catch (e) {
    console.error('[offlineCache.read]', e);
    try {
      Taro.removeStorageSync(key);
    } catch (e2) {
      console.error('[offlineCache.read.clean]', e2);
    }
    return null;
  }
};

/**
 * 版本比对：缓存版本与当前数据版本一致视为新鲜。
 * 版本不一致时由页面用网络数据静默覆盖缓存完成刷新（R5 §6.5：恢复网络后自动更新）。
 */
export const isCacheFresh = (cachedVersion?: string, currentVersion?: string): boolean =>
  !!cachedVersion && !!currentVersion && cachedVersion === currentVersion;

/** 缓存距今的分钟数（向下取整，负值按 0），供「离线数据 · N 分钟前」文案使用 */
export const cacheAgeMinutes = (cachedAt: number): number =>
  Math.max(0, Math.floor((Date.now() - cachedAt) / 60000));
