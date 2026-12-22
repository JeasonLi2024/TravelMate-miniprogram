const cloud = require('wx-server-sdk');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const recruitsCol = db.collection('recruits');
const usersCol = db.collection('users');
const tripsCol = db.collection('trips');

const now = () => new Date().toISOString();

const CATEGORIES = ['carpool', 'room', 'trip'];
const SCOPES = ['campus', 'public'];
const ROOM_GENDER_RULES = ['same_gender', 'campus_same_gender', 'any'];

/**
 * 校名隐私脱敏：无校名返回空串；hideFull 时脱敏为「{city}高校」
 */
function maskSchoolName(university, homeCity, hideFull) {
  const uni = typeof university === 'string' ? university.trim() : '';
  if (!uni) return '';
  if (hideFull) {
    const city = typeof homeCity === 'string' ? homeCity.trim() : '';
    return `${city || '同城'}高校`;
  }
  return uni;
}

/**
 * 校内圈路线脱敏：非学生浏览时隐藏精确车次号、校门/楼栋及数字门牌，保留城市/大方向
 */
function maskCampusRoute(routeText) {
  const raw = String(routeText || '');
  if (!raw) return '';
  return raw
    .replace(/[GDZTCKY]\d{1,4}/gi, '约定班次')
    .replace(/([东西南北中]|\d+号?)(校?门|宿舍|公寓|楼|校区)/g, '校园集合点')
    .replace(/\d+\s*(号院|号楼|栋|单元|室|弄|巷|号(?!线))/g, '集合点')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 从用户文档构造只读招募作者快照
 */
function buildAuthorSnapshot(user, openid) {
  const u = user || {};
  const sp = u.socialProfile && typeof u.socialProfile === 'object' ? u.socialProfile : {};
  const tp = u.travelProfile && typeof u.travelProfile === 'object' ? u.travelProfile : {};
  const privacy = u.privacy && typeof u.privacy === 'object' ? u.privacy : {};
  const identity = u.identity === 'student' ? 'student' : 'public';
  const homeCity =
    (typeof sp.homeCity === 'string' ? sp.homeCity.trim() : '') ||
    (typeof tp.campusCity === 'string' ? tp.campusCity.trim() : '');
  const schoolDisplay = maskSchoolName(sp.university, homeCity, Boolean(privacy.hideSchoolFull));
  const gradeOrRole = typeof sp.gradeOrRole === 'string' ? sp.gradeOrRole.trim() : '';

  return {
    openid,
    nickname: u.nickname || `旅行家${String(openid || '').slice(-4)}`,
    avatarUrl: u.avatarUrl || '',
    identity,
    schoolDisplay,
    homeCity,
    gradeOrRole,
    ...(sp.sleepStyle ? { sleepStyle: sp.sleepStyle } : {}),
    ...(sp.mbti ? { mbti: sp.mbti } : {}),
    interestTags: Array.isArray(u.interestTags) ? u.interestTags.slice(0, 20) : [],
    budgetLevel: typeof tp.budgetLevel === 'string' ? tp.budgetLevel : '',
    ...(u.trustProfile && typeof u.trustProfile === 'object' ? { trustProfile: u.trustProfile } : {})
  };
}

/**
 * 按浏览者身份脱敏校内圈招募副本（不修改原库记录）
 */
function sanitizeRecruitForViewer(doc, viewerIdentity, viewerOpenid) {
  if (!doc) return doc;
  const isMine = Boolean(viewerOpenid && doc._openid === viewerOpenid);
  const hasApplied = Boolean(
    viewerOpenid &&
      Array.isArray(doc.applicantOpenids) &&
      doc.applicantOpenids.includes(viewerOpenid)
  );
  const snap =
    doc.authorSnapshot && typeof doc.authorSnapshot === 'object' ? doc.authorSnapshot : {};
  const { openid: _snapOpenid, ...cleanSnap } = snap;
  const shouldMask = doc.scope === 'campus' && viewerIdentity !== 'student' && !isMine;
  const {
    _openid: _authorOpenid,
    applicantOpenids: _applicants,
    tripJoinedOpenids: _joinedViaRecruit,
    ...restDoc
  } = doc;

  return {
    ...restDoc,
    ...(shouldMask ? { routeText: maskCampusRoute(doc.routeText), maskedForPublic: true } : {}),
    isMine,
    hasApplied,
    authorSnapshot: shouldMask
      ? {
          ...cleanSnap,
          schoolDisplay: `${cleanSnap.homeCity || '同城'}高校`
        }
      : cleanSnap
  };
}

/**
 * 清洗习惯标签数组：去空白、限 12 字、去重、最多 8 个
 */
function sanitizeHabitTags(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().slice(0, 12);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 8) break;
  }
  return out;
}

async function getUserDoc(openid) {
  const res = await usersCol.where({ _openid: openid }).limit(1).get();
  return res.data[0] || null;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event || {};
  try {
    // ---- 1. 双圈招募列表 ----
    if (action === 'list') {
      const me = await getUserDoc(OPENID);
      const viewerIdentity = me && me.identity === 'student' ? 'student' : 'public';
      const blockedSet = new Set(Array.isArray(me && me.blockedOpenids) ? me.blockedOpenids : []);

      const scope = SCOPES.includes(payload.scope) ? payload.scope : '';
      const category = CATEGORIES.includes(payload.category) ? payload.category : '';
      const keyword = typeof payload.keyword === 'string' ? payload.keyword.trim().toLowerCase() : '';
      const limit = Math.min(100, Math.max(1, Number(payload.limit) || 50));

      const res = await recruitsCol
        .where({ status: _.neq('closed') })
        .orderBy('createdAt', 'desc')
        .limit(300)
        .get();

      const counts = { campus: 0, public: 0 };
      const filtered = [];

      for (const rawDoc of res.data) {
        if (!rawDoc || rawDoc.status === 'closed') continue;
        if (blockedSet.has(rawDoc._openid)) continue;

        if (rawDoc.scope === 'campus') counts.campus += 1;
        else if (rawDoc.scope === 'public') counts.public += 1;

        if (scope && rawDoc.scope !== scope) continue;
        if (category && rawDoc.category !== category) continue;

        const viewDoc = sanitizeRecruitForViewer(rawDoc, viewerIdentity, OPENID);
        if (keyword) {
          const hay = `${viewDoc.title || ''} ${viewDoc.routeText || ''} ${viewDoc.dateText || ''}`.toLowerCase();
          if (!hay.includes(keyword)) continue;
        }
        if (filtered.length < limit) {
          filtered.push(viewDoc);
        }
      }

      return {
        code: 0,
        message: 'ok',
        data: {
          list: filtered,
          counts,
          viewerIdentity
        }
      };
    }

    // ---- 2. 发布招募 ----
    if (action === 'create') {
      if (payload.safetyAgreed !== true) {
        return { code: 1, message: '请先确认安全须知', data: null };
      }
      const category = payload.category;
      if (!CATEGORIES.includes(category)) {
        return { code: 1, message: '招募分类不合法', data: null };
      }
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      if (title.length < 2 || title.length > 40) {
        return { code: 1, message: '标题需为 2-40 字', data: null };
      }
      const routeText = typeof payload.routeText === 'string' ? payload.routeText.trim() : '';
      if (routeText.length < 2 || routeText.length > 60) {
        return { code: 1, message: '路线或目的地需为 2-60 字', data: null };
      }
      const dateText = typeof payload.dateText === 'string' ? payload.dateText.trim() : '';
      if (dateText.length < 2 || dateText.length > 30) {
        return { code: 1, message: '日期说明需为 2-30 字', data: null };
      }
      const needSpots = Number(payload.needSpots);
      if (!Number.isInteger(needSpots) || needSpots < 1 || needSpots > 12) {
        return { code: 1, message: '招募人数需为 1-12 的整数', data: null };
      }
      const roomGenderRule = payload.roomGenderRule;
      if (
        roomGenderRule !== undefined &&
        roomGenderRule !== '' &&
        !ROOM_GENDER_RULES.includes(roomGenderRule)
      ) {
        return { code: 1, message: '拼房偏好参数不合法', data: null };
      }
      if (payload.scope !== undefined && !SCOPES.includes(payload.scope)) {
        return { code: 1, message: '发布圈层不合法', data: null };
      }

      const me = await getUserDoc(OPENID);
      const viewerIdentity = (me && me.identity) === 'student' ? 'student' : 'public';
      const scope =
        viewerIdentity === 'student'
          ? payload.scope === 'public'
            ? 'public'
            : 'campus'
          : payload.scope === 'campus'
            ? 'campus'
            : 'public';

      if (viewerIdentity !== 'student' && scope === 'campus') {
        return { code: 1, message: '校内圈仅限高校学生身份发布', data: null };
      }

      const budgetText =
        typeof payload.budgetText === 'string' ? payload.budgetText.trim().slice(0, 30) : '';
      const habitTags = sanitizeHabitTags(payload.habitTags);

      const contentForCheck = [title, routeText, dateText, budgetText, ...habitTags]
        .filter(Boolean)
        .join('\n');
      const verdict = await checkTextOrReject(OPENID, contentForCheck, 3);
      if (verdict) {
        return { code: 1, message: verdict, data: null };
      }

      let verifiedTripId = '';
      if (typeof payload.tripId === 'string' && payload.tripId.trim()) {
        const tid = payload.tripId.trim();
        const tripRes = await tripsCol.doc(tid).get().catch(() => null);
        const trip = tripRes && tripRes.data;
        if (!trip || trip.deletedAt) {
          return { code: 1, message: '关联行程不存在', data: null };
        }
        if (!Array.isArray(trip.memberOpenids) || !trip.memberOpenids.includes(OPENID)) {
          return { code: 1, message: '仅行程成员可关联招募', data: null };
        }
        verifiedTripId = tid;
      }

      const timestamp = now();
      const authorSnapshot = buildAuthorSnapshot(me, OPENID);
      const doc = {
        _openid: OPENID,
        scope,
        category,
        title,
        routeText,
        dateText,
        needSpots,
        joinedCount: 0,
        ...(budgetText ? { budgetText } : {}),
        ...(roomGenderRule ? { roomGenderRule } : {}),
        habitTags,
        safetyAgreed: true,
        ...(verifiedTripId ? { tripId: verifiedTripId } : {}),
        applicantOpenids: [],
        status: 'open',
        authorSnapshot,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      const added = await recruitsCol.add({ data: doc });
      return {
        code: 0,
        message: 'ok',
        data: sanitizeRecruitForViewer({ ...doc, _id: added._id }, viewerIdentity, OPENID)
      };
    }

    // ---- 3. 申请加入招募（含联动入队） ----
    if (action === 'apply') {
      const recruitId = typeof payload.recruitId === 'string' ? payload.recruitId.trim() : '';
      if (!recruitId) {
        return { code: 1, message: '缺少 recruitId', data: null };
      }

      const [me, postRes] = await Promise.all([
        getUserDoc(OPENID),
        recruitsCol.doc(recruitId).get().catch(() => null)
      ]);
      const viewerIdentity = (me && me.identity) === 'student' ? 'student' : 'public';
      const post = postRes && postRes.data;
      if (!post) {
        return { code: 1, message: '招募不存在', data: null };
      }
      if (post._openid === OPENID) {
        return { code: 1, message: '不能申请自己发起的招募', data: null };
      }
      if (post.scope === 'campus' && viewerIdentity !== 'student') {
        return { code: 1, message: '仅支持学生身份申请校内招募', data: null };
      }
      const applicants = Array.isArray(post.applicantOpenids) ? post.applicantOpenids : [];
      if (post.status !== 'closed' && applicants.includes(OPENID)) {
        return {
          code: 0,
          message: 'ok',
          data: {
            post: sanitizeRecruitForViewer(post, viewerIdentity, OPENID),
            joinedTripId: post.tripId || null
          }
        };
      }
      if (post.status !== 'open') {
        return {
          code: 1,
          message: post.status === 'full' ? '该招募已满员' : '该招募已关闭',
          data: null
        };
      }

      const timestamp = now();
      await recruitsCol.doc(recruitId).update({
        data: {
          applicantOpenids: _.addToSet(OPENID),
          updatedAt: timestamp
        }
      });
      const afterRes = await recruitsCol.doc(recruitId).get();
      const afterPost = afterRes.data;
      const nextCount = Array.isArray(afterPost.applicantOpenids)
        ? afterPost.applicantOpenids.length
        : 0;
      const nextStatus =
        afterPost.status === 'closed'
          ? 'closed'
          : nextCount >= (afterPost.needSpots || 1)
            ? 'full'
            : 'open';
      const syncedAt = now();
      await recruitsCol.doc(recruitId).update({
        data: {
          joinedCount: nextCount,
          status: nextStatus,
          updatedAt: syncedAt
        }
      });
      const updated = {
        ...afterPost,
        joinedCount: nextCount,
        status: nextStatus,
        updatedAt: syncedAt
      };

      let joinedTripId = null;
      if (updated.tripId) {
        try {
          const tripRes = await tripsCol.doc(updated.tripId).get().catch(() => null);
          const trip = tripRes && tripRes.data;
          if (trip && !trip.deletedAt) {
            joinedTripId = updated.tripId;
            const memberOpenids = Array.isArray(trip.memberOpenids) ? trip.memberOpenids : [];
            if (!memberOpenids.includes(OPENID)) {
              const nextMembers = [...memberOpenids, OPENID];
              await tripsCol.doc(updated.tripId).update({
                data: {
                  memberOpenids: _.set(nextMembers),
                  memberCount: nextMembers.length,
                  updatedAt: now()
                }
              });
              // 记录由本招募带入的成员，取消申请时只退出这部分成员，不误删原本同行成员
              await recruitsCol.doc(recruitId).update({
                data: {
                  tripJoinedOpenids: _.addToSet(OPENID)
                }
              });
            }
          }
        } catch (e) {
          console.warn('[square.apply] 联动加入行程失败', updated.tripId, e && e.message);
        }
      }

      return {
        code: 0,
        message: 'ok',
        data: {
          post: sanitizeRecruitForViewer(updated, viewerIdentity, OPENID),
          joinedTripId
        }
      };
    }

    // ---- 4. 取消申请（联动退出由本招募带入的行程成员） ----
    if (action === 'cancelApply') {
      const recruitId = typeof payload.recruitId === 'string' ? payload.recruitId.trim() : '';
      if (!recruitId) {
        return { code: 1, message: '缺少 recruitId', data: null };
      }
      const [me, postRes] = await Promise.all([
        getUserDoc(OPENID),
        recruitsCol.doc(recruitId).get().catch(() => null)
      ]);
      const viewerIdentity = (me && me.identity) === 'student' ? 'student' : 'public';
      const post = postRes && postRes.data;
      if (!post) {
        return { code: 1, message: '招募不存在', data: null };
      }

      await recruitsCol.doc(recruitId).update({
        data: {
          applicantOpenids: _.pull(OPENID),
          updatedAt: now()
        }
      });
      const afterRes = await recruitsCol.doc(recruitId).get();
      const afterPost = afterRes.data;
      const nextCount = Array.isArray(afterPost.applicantOpenids)
        ? afterPost.applicantOpenids.length
        : 0;
      const nextStatus =
        afterPost.status === 'closed'
          ? 'closed'
          : nextCount >= (afterPost.needSpots || 1)
            ? 'full'
            : 'open';
      const syncedAt = now();
      const joinedViaRecruit = Array.isArray(afterPost.tripJoinedOpenids)
        ? afterPost.tripJoinedOpenids.includes(OPENID)
        : false;
      await recruitsCol.doc(recruitId).update({
        data: {
          joinedCount: nextCount,
          status: nextStatus,
          ...(joinedViaRecruit ? { tripJoinedOpenids: _.pull(OPENID) } : {}),
          updatedAt: syncedAt
        }
      });

      if (joinedViaRecruit && afterPost.tripId) {
        try {
          const tripRes = await tripsCol.doc(afterPost.tripId).get().catch(() => null);
          const trip = tripRes && tripRes.data;
          if (trip && !trip.deletedAt && trip.creatorOpenid !== OPENID) {
            const memberOpenids = Array.isArray(trip.memberOpenids) ? trip.memberOpenids : [];
            if (memberOpenids.includes(OPENID)) {
              const nextMembers = memberOpenids.filter((o) => o !== OPENID);
              await tripsCol.doc(afterPost.tripId).update({
                data: {
                  memberOpenids: _.set(nextMembers),
                  memberCount: nextMembers.length,
                  updatedAt: now()
                }
              });
            }
          }
        } catch (e) {
          console.warn('[square.cancelApply] 联动退出行程失败', afterPost.tripId, e && e.message);
        }
      }

      return {
        code: 0,
        message: 'ok',
        data: sanitizeRecruitForViewer(
          {
            ...afterPost,
            joinedCount: nextCount,
            status: nextStatus,
            updatedAt: syncedAt
          },
          viewerIdentity,
          OPENID
        )
      };
    }

    // ---- 5. 关闭招募（仅发起人） ----
    if (action === 'close') {
      const recruitId = typeof payload.recruitId === 'string' ? payload.recruitId.trim() : '';
      if (!recruitId) {
        return { code: 1, message: '缺少 recruitId', data: null };
      }
      const [me, postRes] = await Promise.all([
        getUserDoc(OPENID),
        recruitsCol.doc(recruitId).get().catch(() => null)
      ]);
      const viewerIdentity = (me && me.identity) === 'student' ? 'student' : 'public';
      const post = postRes && postRes.data;
      if (!post) {
        return { code: 1, message: '招募不存在', data: null };
      }
      if (post._openid !== OPENID) {
        return { code: 1, message: '仅发起人可关闭招募', data: null };
      }
      if (post.status === 'closed') {
        return { code: 0, message: 'ok', data: sanitizeRecruitForViewer(post, viewerIdentity, OPENID) };
      }
      const closedAt = now();
      await recruitsCol.doc(recruitId).update({
        data: {
          status: 'closed',
          updatedAt: closedAt
        }
      });
      return {
        code: 0,
        message: 'ok',
        data: sanitizeRecruitForViewer(
          {
            ...post,
            status: 'closed',
            updatedAt: closedAt
          },
          viewerIdentity,
          OPENID
        )
      };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
