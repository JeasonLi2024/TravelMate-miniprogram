// ============================================
// 候选池（S8，联合规划 §5.3 S2）：
// 核心区县 × 类别 各一次输入提示（filter=分类编码，P10/P11 实测），上限 12 次；
// 某区县+类别不足 5 个 → 地点搜索 region(adcode,2) 兜底（P7 实测，双源+预算内）；
// 缓存 7 天（storage cand:{city}:v1）；去重、剔无坐标、上限 150；
// 景点候选 <30 视为池不可用（enough=false），调用方走自由链路回退
// ============================================
import Taro from '@tarojs/taro';
import { suggest, searchPlaces } from './poisearch';
import { POI_CATEGORY_MAP, CANDIDATE_POOL_RULES, SEGMENT_MODE_RULES } from './constants';
import type { CityGeoContext, SearchCandidate } from '../types';

export interface CandidatePool {
  candidates: SearchCandidate[];
  /** 景点候选数（判断 enough） */
  sightCount: number;
  /** 池是否可用（sightCount ≥ minSightCount） */
  enough: boolean;
  /** 构建说明（日志/调试） */
  notes: string[];
}

const CATEGORY_KEYWORD: Record<string, string> = {
  sight: '景点',
  food: '美食'
};

function tencentFilter(category: string): string {
  return `category=${POI_CATEGORY_MAP[category].tencent.join(',')}`;
}

function readCache(city: string): CandidatePool | null {
  try {
    const v = Taro.getStorageSync(`cand:${city}:v1`);
    if (v && Array.isArray(v.candidates) && Date.now() - v.at < CANDIDATE_POOL_RULES.cacheDays * 86400000) {
      return v as CandidatePool;
    }
  } catch (e) {
    // 无缓存
  }
  return null;
}

function writeCache(city: string, pool: CandidatePool): void {
  try {
    Taro.setStorageSync(`cand:${city}:v1`, { ...pool, at: Date.now() });
  } catch (e) {
    // 存储失败：仅本次不缓存
  }
}

/**
 * 构建候选池。失败（区县/搜索全部不可用）抛错由调用方回退自由链路。
 */
export async function buildCandidatePool(
  city: string,
  geo: CityGeoContext,
  prefs: string[]
): Promise<CandidatePool> {
  const cached = readCache(city);
  if (cached) {
    console.warn('[candPool] 缓存命中:', cached.candidates.length, '个候选');
    return cached;
  }
  const notes: string[] = [];
  // 核心区县（距市中心 ≤ coreDistrictKm，按距离取前 N）
  const core = geo.districts
    .map((d) => ({ ...d, km: Math.hypot(d.lat - geo.center.lat, d.lng - geo.center.lng) * 111 }))
    .filter((d) => d.km <= SEGMENT_MODE_RULES.coreDistrictKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, CANDIDATE_POOL_RULES.maxDistricts);
  const districts = core.length > 0 ? core : geo.districts.slice(0, CANDIDATE_POOL_RULES.maxDistricts);
  // 类别：sight 必有；偏好含美食或需要餐食锚点时加 food
  const categories: string[] = ['sight'];
  if (prefs.some((p) => /美食|吃/.test(p)) || true) categories.push('food'); // 餐食锚点默认带上（行程必须安排吃饭）
  notes.push(`核心区县 ${districts.length} 个 × 类别 ${categories.join('/')}`);

  const byId = new Map<string, SearchCandidate>();
  let requests = 0;
  const wantFood = prefs.some((p) => /美食优先/.test(p));

  // B1-3/N1：区县×类别任务列表 + 4 并发 worker（腾讯限速 4/s 下建池 6~10s → ≈3~5s）。
  // 预算语义不变：worker 同步段（预算检查+计数）无 await，单线程下原子，并发不会超发 maxRequests。
  const tasks = districts.flatMap((d) => categories.map((category) => ({ d, category })));
  let cursor = 0;
  const worker = async () => {
    while (cursor < tasks.length) {
      const { d, category } = tasks[cursor++];
      if (requests >= CANDIDATE_POOL_RULES.maxRequests) return; // 预算用尽：剩余任务放弃
      let bucket: SearchCandidate[] = [];
      try {
        requests += 1;
        bucket = await suggest(CATEGORY_KEYWORD[category] || category, {
          city,
          region: d.name,
          regionFix: true,
          filter: tencentFilter(category),
          pageSize: 10
        });
      } catch (e: any) {
        notes.push(`${d.name}/${category} 输入提示失败: ${String(e?.message || e).slice(0, 40)}`);
      }
      // 兜底：地点搜索 region(adcode,2) + 分类（P7 区县级限定）
      if (bucket.length < CANDIDATE_POOL_RULES.perBucketMin && d.adcode && requests < CANDIDATE_POOL_RULES.maxRequests) {
        try {
          requests += 1;
          bucket = await searchPlaces({
            keyword: CATEGORY_KEYWORD[category] || category,
            city,
            adcode: d.adcode,
            filter: tencentFilter(category),
            pageSize: 10
          });
        } catch (e: any) {
          notes.push(`${d.name}/${category} 地点搜索兜底失败: ${String(e?.message || e).slice(0, 40)}`);
        }
      }
      for (const c of bucket) {
        if (!byId.has(c.id)) {
          byId.set(c.id, { ...c, category: c.category || category, adcode: c.adcode || d.adcode, district: c.district || d.name });
        }
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  // 无坐标剔除 + 上限
  let candidates = [...byId.values()].filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
  if (candidates.length > CANDIDATE_POOL_RULES.poolMax) {
    candidates = candidates.slice(0, CANDIDATE_POOL_RULES.poolMax);
  }
  const sightCount = candidates.filter(
    (c) => (c.category || '').includes('景点') || (c.category || '').includes('文化') || (c.categoryCode || '').startsWith('22') || (c.categoryCode || '').startsWith('23')
  ).length;
  const pool: CandidatePool = {
    candidates,
    sightCount,
    enough: sightCount >= CANDIDATE_POOL_RULES.minSightCount,
    notes
  };
  console.warn(
    `[candPool] ${city}: ${candidates.length} 候选（景点 ${sightCount}，enough=${pool.enough}），请求 ${requests} 次${wantFood ? '（含美食偏好）' : ''}`,
    notes.join('；')
  );
  if (pool.enough) writeCache(city, pool);
  return pool;
}

/** 池内按 ID 查找 */
export function poolFind(pool: CandidatePool, poiId: string): SearchCandidate | null {
  return pool.candidates.find((c) => c.id === poiId) || null;
}

/** 同区县同类候选（补齐/替换用），可排除已用 ID */
export function poolPickAlternatives(
  pool: CandidatePool,
  adcode: string,
  categoryPrefix: string,
  excludeIds: string[],
  near?: { lat: number; lng: number }
): SearchCandidate[] {
  const list = pool.candidates.filter(
    (c) =>
      c.adcode === adcode &&
      (c.category || '').startsWith(categoryPrefix.slice(0, 2)) &&
      !excludeIds.includes(c.id)
  );
  if (near) {
    list.sort(
      (a, b) =>
        Math.hypot(a.lat - near.lat, a.lng - near.lng) - Math.hypot(b.lat - near.lat, b.lng - near.lng)
    );
  }
  return list;
}
