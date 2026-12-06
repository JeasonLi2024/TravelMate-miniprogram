const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const storiesCol = db.collection('stories');

exports.main = async (event) => {
  const { action, payload = {} } = event;
  try {
    // ---- 保存照片故事（按 tripId 覆盖式 upsert） ----
    if (action === 'saveStory') {
      const story = payload.story;
      if (!story || !story.tripId) throw new Error('缺少 story.tripId');
      const exist = await storiesCol.where({ tripId: story.tripId }).limit(1).get();
      if (exist.data.length > 0) {
        await storiesCol.doc(exist.data[0]._id).update({ data: story });
        return { code: 0, message: 'ok', data: { ...story, _id: exist.data[0]._id } };
      }
      const added = await storiesCol.add({ data: story });
      return { code: 0, message: 'ok', data: { ...story, _id: added._id } };
    }

    // ---- 读取照片故事（无则返回 null） ----
    if (action === 'getStory') {
      const tripId = payload.tripId;
      if (!tripId) throw new Error('缺少 tripId');
      const res = await storiesCol.where({ tripId }).limit(1).get();
      return { code: 0, message: 'ok', data: res.data[0] || null };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
