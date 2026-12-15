// ============================================
// publiccard：行程透明卡（免登录脱敏只读，设计文档 §4/§8）
// 独立函数以便在安全规则中单独放行未登录调用，
// 不暴露 trips 的其他能力（getTrip/互评等仍需登录态）
// ============================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const tripsCol = db.collection('trips');
const usersCol = db.collection('users');
const checkinsCol = db.collection('checkins');

// 内容安全共享契约（R5「违规图片不进入动态流」/ N3）：hidden 清空照片数组；photoReview.rejected 的原始下标从照片数组副本剔除
function stripRejectedPhotos(doc) {
  if (!doc || doc.hidden === true) return { photos: [], photoUrls: [] };
  const review = doc.photoReview;
  const rejected =
    review && typeof review === 'object' && Array.isArray(review.rejected) ? review.rejected : [];
  if (rejected.length === 0) return { photos: doc.photos || [], photoUrls: doc.photoUrls || [] };
  return {
    photos: (doc.photos || []).filter((_, i) => !rejected.includes(i)),
    photoUrls: (doc.photoUrls || []).filter((_, i) => !rejected.includes(i))
  };
}

/** 透明卡天气一句话（复用 weather 云函数，失败降级省略） */
async function publicCardWeather(dest) {
  if (!dest) return null;
  try {
    const res = await Promise.race([
      cloud.callFunction({
        name: 'weather',
        data: {
          action: 'getForecast',
          payload: { city: { name: dest.city, lat: dest.lat, lng: dest.lng } }
        }
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
    ]);
    const { code, data } = res.result || {};
    if (code !== 0 || !data || !Array.isArray(data.days) || data.days.length === 0) return null;
    const d0 = data.days[0];
    return { text: d0.text, tempMin: d0.tempMin, tempMax: d0.tempMax };
  } catch (e) {
    return null; // 降级：应急条省略天气格
  }
}

/**
 * 透明卡数据组装（脱敏只读）：
 * 不返回 openid、手机号、实时位置、互评明细；仅按 tripId 精确查询，无列表枚举能力
 */
async function buildPublicCard(tripId) {
  if (!tripId) throw new Error('参数不完整');
  const tripRes = await tripsCol.doc(tripId).get();
  const trip = tripRes.data;
  if (!trip) throw new Error('出行不存在');
  // 软删出行（T13.2）：透明卡不可见，调用方得到 code 1
  if (trip.deletedAt) throw new Error('出行不存在');

  // 成员信誉摘要（保护规则：completedTrips<2 新搭子不显示星级；无互评无星级）
  const openids = trip.memberOpenids || [];
  const users = openids.length
    ? await usersCol.where({ _openid: _.in(openids) }).get()
    : { data: [] };
  const members = openids.map((o) => {
    const u = users.data.find((x) => x._openid === o);
    const tp = (u && u.trustProfile) || {};
    const completed = tp.completedTrips || 0;
    const sum = (tp.ratings && tp.ratings.sum) || 0;
    const count = (tp.ratings && tp.ratings.count) || 0;
    const hasRating = completed >= 2 && count > 0;
    return {
      nickname: (u && u.nickname) || o.slice(0, 6),
      avatarUrl: (u && u.avatarUrl) || '',
      star: hasRating ? Math.round((sum / count) * 10) / 10 : null,
      completedTrips: completed,
      isNewcomer: completed < 2
    };
  });

  // 行程天数进度
  const DAY_MS = 24 * 3600 * 1000;
  const startMs = new Date(`${trip.startDate}T00:00:00+08:00`).getTime();
  const endMs = new Date(`${trip.endDate}T00:00:00+08:00`).getTime();
  const total =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? Math.round((endMs - startMs) / DAY_MS) + 1
      : 0;
  let day = 0;
  if (total > 0) {
    if (trip.status === 'finished') day = total;
    else if (trip.status === 'ongoing') {
      day = Math.floor((Date.now() - startMs) / DAY_MS) + 1;
      day = Math.min(Math.max(day, 1), total);
    }
  }

  // 打卡/照片统计（内容安全 T5.4：hidden 打卡不计入，photoReview.rejected 照片剔除后再统计）
  const checkins = await checkinsCol.where({ tripId }).limit(1000).get();
  const visibleCheckins = checkins.data.filter((c) => c.hidden !== true);
  const checkinCount = visibleCheckins.length;
  const photoCount = visibleCheckins.reduce((s, c) => {
    const cleaned = stripRejectedPhotos(c);
    return s + (cleaned.photoUrls.length || cleaned.photos.length);
  }, 0);

  const weather = await publicCardWeather(trip.destination);

  return {
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    destination: { city: trip.destination && trip.destination.city, name: trip.destination && trip.destination.name },
    status: trip.status,
    sourceType: trip.sourceType || null,
    sourceRefId: trip.sourceRefId || null,
    dayProgress: { day, total },
    checkinCount,
    photoCount,
    members,
    weather,
    emergency: { consular: '12308', police: '110', medical: '120', fire: '119' }
  };
}

exports.main = async (event) => {
  // 兼容两种入参：{ tripId }（H5 直调）与 { action, payload: { tripId } }（统一通道）
  const payload = (event && event.payload) || {};
  const tripId = event.tripId || payload.tripId;
  try {
    const card = await buildPublicCard(tripId);
    return { code: 0, message: 'ok', data: card };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
