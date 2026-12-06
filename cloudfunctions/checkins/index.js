const cloud = require('wx-server-sdk');
const { TEXT_REJECT_MSG, checkText, submitMediaChecks } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const checkinsCol = db.collection('checkins');
const itinerariesCol = db.collection('itineraries');
const usersCol = db.collection('users');

const now = () => new Date().toISOString();
const MAX_LIMIT = 100;

const genCheckinId = () =>
  `ck_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  try {
    // ---- 分配打卡 ID（支持先取号、离线暂存后再提交） ----
    if (action === 'allocId') {
      return { code: 0, message: 'ok', data: { checkinId: genCheckinId() } };
    }

    // ---- 创建打卡（同行程项每人限 1 条） ----
    if (action === 'createCheckin') {
      const { tripId, itineraryId, poiName, lat, lng, freeCheckin, photos, photoUrls, note, checkinId } = payload;
      // ---- 内容安全：备注送审（scene 2 评论；空备注跳过），拒绝则不写库 ----
      const noteText = String(note || '').slice(0, 200);
      const textVerdict = await checkText(OPENID, noteText, 2);
      if (!textVerdict.ok) {
        return { code: 1, message: TEXT_REJECT_MSG, data: null };
      }
      if (!tripId) throw new Error('缺少 tripId');
      if (itineraryId) {
        const dup = await checkinsCol
          .where({ tripId, itineraryId, _openid: OPENID })
          .count();
        if (dup.total > 0) throw new Error('该行程项已打过卡，可编辑追加照片');
      }

      const checkin = {
        _id: checkinId || genCheckinId(),
        tripId,
        _openid: OPENID,
        itineraryId: itineraryId || '',
        poiName: String(poiName || '').slice(0, 30) || '自由打卡',
        lat: Number(lat) || 0,
        lng: Number(lng) || 0,
        freeCheckin: !!freeCheckin,
        photos: photos || [],
        photoUrls: photoUrls || [],
        note: String(note || '').slice(0, 200),
        checkedAt: now(),
        createdAt: now()
      };
      // 有照片时先标记待审（先写后审）；文本审核接口故障时放行留痕
      if (Array.isArray(checkin.photos) && checkin.photos.length > 0) {
        checkin.photoReview = 'pending';
      }
      if (textVerdict.skipped) checkin.secCheck = 'skipped';
      // 打卡人昵称头像
      const me = await usersCol.where({ _openid: OPENID }).limit(1).get();
      checkin.nickname = (me.data[0] && me.data[0].nickname) || '';
      checkin.avatarUrl = (me.data[0] && me.data[0].avatarUrl) || '';

      await checkinsCol.add({ data: checkin });

      // 冗余回写行程项打卡成员
      if (itineraryId) {
        const itRes = await itinerariesCol.doc(itineraryId).get().catch(() => null);
        const it = itRes && itRes.data;
        if (it) {
          const openids = it.checkedInOpenids || [];
          if (!openids.includes(OPENID)) {
            openids.push(OPENID);
            const users = await usersCol.where({ _openid: _.in(openids) }).get();
            const avatars = [];
            for (const o of openids) {
              const u = users.data.find((x) => x._openid === o);
              if (u && u.avatarUrl) avatars.push(u.avatarUrl);
            }
            await itinerariesCol.doc(itineraryId).update({
              data: { checkedInOpenids: openids, checkedInAvatars: avatars }
            });
          }
        }
      }

      // ---- 照片异步送审（mediaCheckAsync）：先写后审，审核结果由微信推送 seccheck_callback
      // 回写终态；提交失败的下标留在待审集合，交由补偿扫描复投；全部失败标 photoReview: 'error' ----
      const pics = Array.isArray(checkin.photos) ? checkin.photos : [];
      if (pics.length > 0) {
        const { traces } = await submitMediaChecks(
          OPENID,
          pics.map((f, i) => ({ idx: i, fileID: f })),
          checkin._id
        );
        checkin.photoReview = traces.length > 0 ? 'pending' : 'error';
        await checkinsCol.doc(checkin._id).update({
          data: {
            photoReview: checkin.photoReview,
            photoPendingIdx: pics.map((_, i) => i),
            photoTraces: traces.length > 0 ? traces : _.remove()
          }
        });
      }
      return { code: 0, message: 'ok', data: checkin };
    }

    // ---- 编辑打卡（仅本人） ----
    if (action === 'updateCheckin') {
      const { checkinId, photos, photoUrls, note } = payload;
      if (!checkinId) throw new Error('缺少 checkinId');
      const res = await checkinsCol.doc(checkinId).get();
      const c = res.data;
      if (!c) throw new Error('打卡不存在');
      if (c._openid !== OPENID) throw new Error('仅可编辑自己的打卡');

      const data = {};
      // ---- 内容安全：备注送审（scene 2 评论，仅传入时），拒绝则不写库 ----
      if (note !== undefined) {
        const noteText = String(note).slice(0, 200);
        const textVerdict = await checkText(OPENID, noteText, 2);
        if (!textVerdict.ok) {
          return { code: 1, message: TEXT_REJECT_MSG, data: null };
        }
        data.note = noteText;
        if (textVerdict.skipped) data.secCheck = 'skipped';
      }
      if (Array.isArray(photos)) data.photos = photos;
      if (Array.isArray(photoUrls)) data.photoUrls = photoUrls;
      // ---- 照片异步送审（mediaCheckAsync）：先写后审，结果由 seccheck_callback 回写终态；
      // 替换照片时旧 trace 整体作废（迟到回调按 trace 匹配自动忽略），提交失败转补偿复投 ----
      let submitPics = null;
      if (Array.isArray(photos) && photos.length > 0) {
        data.photoReview = 'pending';
        data.photoRejectedIdx = _.remove(); // 新一轮送审重新开始，清掉旧轮违规记录
        submitPics = photos;
      } else if (Array.isArray(photos) && photos.length === 0) {
        // 显式清空照片：无可审内容，直接终态并清掉在途痕迹
        data.photoReview = 'done';
        data.photoTraces = _.remove();
        data.photoPendingIdx = _.remove();
        data.photoRejectedIdx = _.remove();
      }
      if (Object.keys(data).length > 0) {
        await checkinsCol.doc(checkinId).update({ data });
        if (submitPics) {
          const { traces } = await submitMediaChecks(
            OPENID,
            submitPics.map((f, i) => ({ idx: i, fileID: f })),
            checkinId
          );
          await checkinsCol.doc(checkinId).update({
            data: {
              photoReview: traces.length > 0 ? 'pending' : 'error',
              photoPendingIdx: submitPics.map((_, i) => i),
              photoTraces: traces.length > 0 ? traces : _.remove()
            }
          });
        }
      }
      return { code: 0, message: 'ok', data: { ...c, ...data } };
    }

    // ---- 打卡流水（按时间倒序；过滤下架与拉黑成员的打卡） ----
    if (action === 'listCheckins') {
      if (!payload.tripId) throw new Error('缺少 tripId');
      const limit = Math.min(Number(payload.limit) || 20, MAX_LIMIT);
      // 拉黑过滤：先取调用方 blockedOpenids（字段缺省 → 不过滤）
      const meRes = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const blockedOpenids =
        meRes.data[0] && Array.isArray(meRes.data[0].blockedOpenids)
          ? meRes.data[0].blockedOpenids
          : [];
      const res = await checkinsCol
        .where({ tripId: payload.tripId })
        .orderBy('checkedAt', 'desc')
        .limit(limit)
        .get();
      // 举报下架（hidden）与拉黑成员的打卡不再出现在动态流；排序口径不变
      const list = res.data.filter(
        (c) =>
          c.hidden !== true &&
          !(blockedOpenids.length > 0 && blockedOpenids.includes(c._openid))
      );
      return { code: 0, message: 'ok', data: list };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
