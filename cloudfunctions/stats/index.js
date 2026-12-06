const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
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

// Haversine 距离（米），口径与前端 src/utils/geo.ts 一致
function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

exports.main = async (event) => {
  const { action, payload = {} } = event;
  try {
    // ---- 行程回顾统计（口径与 docs/05 §6 一致） ----
    if (action === 'getTripStats') {
      const tripId = payload.tripId;
      if (!tripId) throw new Error('缺少 tripId');
      const res = await checkinsCol
        .where({ tripId })
        .orderBy('checkedAt', 'asc')
        .limit(100)
        .get();
      // 内容安全（T5.4）：hidden 打卡跳过（不计数、不返回）；photoReview.rejected 照片剔除后再统计
      const checkins = res.data
        .filter((c) => c.hidden !== true)
        .map((c) => {
          const cleaned = stripRejectedPhotos(c);
          return { ...c, photos: cleaned.photos, photoUrls: cleaned.photoUrls };
        });

      // 出行天数：去重自然日
      const days = new Set(checkins.map((c) => String(c.checkedAt || '').slice(0, 10))).size;
      const photoCount = checkins.reduce((s, c) => s + (c.photos || []).length, 0);

      // POI 停留时长：同 POI 首末打卡时间差（分钟），至少 30 分钟
      const byPoi = new Map();
      for (const c of checkins) {
        const t = new Date(c.checkedAt).getTime();
        const cur = byPoi.get(c.poiName);
        if (!cur) byPoi.set(c.poiName, { first: t, last: t });
        else byPoi.set(c.poiName, { first: Math.min(cur.first, t), last: Math.max(cur.last, t) });
      }
      const poiRanking = [...byPoi.entries()]
        .map(([poiName, span]) => {
          const minutes = Math.max(30, Math.round((span.last - span.first) / 60000));
          const photoCount = checkins
            .filter((c) => c.poiName === poiName)
            .reduce((s, c) => s + (c.photos || []).length, 0);
          return { poiName, minutes, photoCount };
        })
        .sort((a, b) => b.minutes - a.minutes);

      // 里程估算：相邻打卡点 Haversine 累加（按时间升序），保留 1 位小数
      let mileageKm = 0;
      for (let i = 1; i < checkins.length; i++) {
        mileageKm +=
          haversineDistance(
            checkins[i - 1].lat,
            checkins[i - 1].lng,
            checkins[i].lat,
            checkins[i].lng
          ) / 1000;
      }
      mileageKm = Math.round(mileageKm * 10) / 10;

      const totalStayMinutes = poiRanking.reduce((s, r) => s + r.minutes, 0);

      return {
        code: 0,
        message: 'ok',
        data: {
          tripId,
          days,
          checkinCount: checkins.length,
          photoCount,
          totalStayMinutes,
          mileageKm,
          poiRanking,
          checkins
        }
      };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
