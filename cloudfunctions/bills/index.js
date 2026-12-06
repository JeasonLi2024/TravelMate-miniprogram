const cloud = require('wx-server-sdk');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const billsCol = db.collection('bills');
const tripsCol = db.collection('trips');
const usersCol = db.collection('users');

const now = () => new Date().toISOString();

/** 校验调用者为行程成员，并返回行程 */
async function assertMember(tripId, openid) {
  const res = await tripsCol.doc(tripId).get();
  const trip = res.data;
  if (!trip) throw new Error('出行不存在');
  if (!(trip.memberOpenids || []).includes(openid)) {
    throw new Error('仅行程成员可操作账本');
  }
  return trip;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;
  try {
    // ---- 记一笔 ----
    if (action === 'addBill') {
      const { tripId, amount, title, category, involvedOpenids } = payload;
      if (!tripId || !(Number(amount) > 0) || !title) {
        throw new Error('参数不完整');
      }
      // ---- 内容安全：账单事项送审（scene 2 评论） ----
      const safeTitle = String(title).slice(0, 20);
      const verdict = await checkTextOrReject(OPENID, safeTitle, 2);
      if (verdict) return { code: 1, message: verdict, data: null };
      const trip = await assertMember(tripId, OPENID);
      const involved = Array.isArray(involvedOpenids)
        ? involvedOpenids.filter((o) => trip.memberOpenids.includes(o))
        : trip.memberOpenids;
      if (involved.length === 0) throw new Error('参与人不能为空');
      const me = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const bill = {
        tripId,
        payerOpenid: OPENID,
        payerNickname: (me.data[0] && me.data[0].nickname) || '',
        payerAvatar: (me.data[0] && me.data[0].avatarUrl) || '',
        amount: Math.round(Number(amount) * 100) / 100,
        title: safeTitle,
        category: ['餐饮', '住宿', '交通', '门票', '其他'].includes(category)
          ? category
          : '其他',
        involvedOpenids: involved,
        createdAt: now()
      };
      const added = await billsCol.add({ data: bill });
      return { code: 0, message: 'ok', data: { ...bill, _id: added._id } };
    }

    // ---- 流水列表（createdAt 倒序） ----
    if (action === 'listBills') {
      await assertMember(payload.tripId, OPENID);
      const res = await billsCol
        .where({ tripId: payload.tripId })
        .orderBy('createdAt', 'desc')
        .limit(200)
        .get();
      return { code: 0, message: 'ok', data: res.data };
    }

    // ---- 删除（仅付款人本人可删） ----
    if (action === 'deleteBill') {
      const res = await billsCol.doc(payload.billId).get();
      const bill = res.data;
      if (!bill) throw new Error('账单不存在');
      if (bill.payerOpenid !== OPENID) throw new Error('仅付款人可删除');
      await billsCol.doc(payload.billId).remove();
      return { code: 0, message: 'ok', data: { deleted: payload.billId } };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
