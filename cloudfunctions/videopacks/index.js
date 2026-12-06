const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const videopacksCol = db.collection('videopacks');

exports.main = async (event) => {
  const { action, payload = {} } = event;
  try {
    // ---- 保存短视频素材包（按 tripId 覆盖式 upsert） ----
    if (action === 'savePack') {
      const pack = payload.pack;
      if (!pack || !pack.tripId) throw new Error('缺少 pack.tripId');
      const exist = await videopacksCol.where({ tripId: pack.tripId }).limit(1).get();
      if (exist.data.length > 0) {
        await videopacksCol.doc(exist.data[0]._id).update({ data: pack });
        return { code: 0, message: 'ok', data: { ...pack, _id: exist.data[0]._id } };
      }
      const added = await videopacksCol.add({ data: pack });
      return { code: 0, message: 'ok', data: { ...pack, _id: added._id } };
    }

    // ---- 读取短视频素材包（无则返回 null） ----
    if (action === 'getPack') {
      const tripId = payload.tripId;
      if (!tripId) throw new Error('缺少 tripId');
      const res = await videopacksCol.where({ tripId }).limit(1).get();
      return { code: 0, message: 'ok', data: res.data[0] || null };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
