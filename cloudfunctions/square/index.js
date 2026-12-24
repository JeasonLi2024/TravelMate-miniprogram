const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const recruitsCol = db.collection('recruits');
const usersCol = db.collection('users');
const tripsCol = db.collection('trips');
const remindersCol = db.collection('reminders');

const now = () => new Date().toISOString();

const CATEGORIES = ['carpool', 'room', 'trip'];
const SCOPES = ['campus', 'public'];
const ROOM_GENDER_RULES = ['same_gender', 'campus_same_gender', 'any'];
const CONTACT_CHANNELS = ['wechat', 'qq', 'email'];

/** 生成不可逆 applicantId，确保绝不向前端泄露申请者 openid */
function makeApplicantId(recruitId, openid) {
  return crypto
    .createHash('sha1')
    .update(`${recruitId || ''}:${openid || ''}`)
    .digest('hex')
    .slice(0, 12);
}

/** 清洗联系方式：{ channel, value, note? }；不合法返回 null */
function sanitizeContact(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const channel = raw.channel;
  if (!CONTACT_CHANNELS.includes(channel)) return null;
  const value = typeof raw.value === 'string' ? raw.value.trim().slice(0, 40) : '';
  if (value.length < 2) return null;
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 30) : '';
  return note ? { channel, value, note } : { channel, value };
}

/** 获取兼容后的申请数组（存量文档无 applications 时将旧 applicantOpenids 视作 approved） */
function getNormalizedApplications(doc) {
  if (doc && Array.isArray(doc.applications)) {
    return doc.applications;
  }
  const legacyOpenids = Array.isArray(doc && doc.applicantOpenids) ? doc.applicantOpenids : [];
  return legacyOpenids.map((oid) => ({
    applicantId: makeApplicantId(doc && doc._id, oid),
    openid: oid,
    status: 'approved',
    intro: '',
    nickname: `旅行家${String(oid || '').slice(-4)}`,
    identity: doc && doc.scope === 'campus' ? 'student' : 'public',
    createdAt: (doc && doc.createdAt) || now()
  }));
}

/**
 * 写入站内提醒（reminders 集合，首页铃铛必达）并 fire-and-forget 触发即时微信订阅消息推送
 */
async function notifyRecruitEvent({
  targetOpenid,
  type,
  title,
  recruitId,
  recruitScope,
  tripId,
  pushData
}) {
  if (!targetOpenid || !recruitId) return;
  try {
    const scope = recruitScope === 'public' ? 'public' : 'campus';
    const ts = now();
    const added = await remindersCol.add({
      data: {
        tripId: tripId || '',
        recruitId,
        recruitScope: scope,
        page: `subpackages/social/pages/square/index?scope=${scope}&recruitId=${recruitId}`,
        type,
        title: String(title || '').slice(0, 80),
        fireAt: ts,
        targetOpenids: [targetOpenid],
        readBy: [],
        pushData: pushData || { main: String(title || '').slice(0, 20) },
        pushStatus: 'pending',
        createdAt: ts
      }
    });
    if (added && added._id) {
      cloud
        .callFunction({
          name: 'reminder_scan',
          data: { action: 'pushNow', reminderId: added._id }
        })
        .catch((err) => {
          console.warn('[square] pushNow 触发失败（已保留站内提醒）:', err && err.message);
        });
    }
  } catch (err) {
    console.warn('[square] 写入提醒失败:', err && err.message);
  }
}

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
 * - 严格剥离所有用户 openid（_openid / applicantOpenids / tripJoinedOpenids / applications[].openid / authorSnapshot.openid）
 * - 发起人联系方式 authorContact 仅在 isMine 或 myApplyStatus === 'approved' 时通过 unlockedAuthorContact 下发
 * - 申请者名单 applications 与待审人数 pendingCount 仅发起人本人可见
 */
function sanitizeRecruitForViewer(doc, viewerIdentity, viewerOpenid) {
  if (!doc) return doc;
  const isMine = Boolean(viewerOpenid && doc._openid === viewerOpenid);
  const apps = getNormalizedApplications(doc);
  const myApp = viewerOpenid ? apps.find((item) => item && item.openid === viewerOpenid) : null;
  const myApplyStatus = myApp && myApp.status ? myApp.status : 'none';
  const hasApplied = myApplyStatus === 'pending' || myApplyStatus === 'approved';
  const hasAuthorContact = Boolean(doc.authorContact && doc.authorContact.value);
  const canSeeAuthorContact = isMine || myApplyStatus === 'approved';

  const snap =
    doc.authorSnapshot && typeof doc.authorSnapshot === 'object' ? doc.authorSnapshot : {};
  const { openid: _snapOpenid, ...cleanSnap } = snap;
  const shouldMask = doc.scope === 'campus' && viewerIdentity !== 'student' && !isMine;
  const {
    _openid: _authorOpenid,
    applicantOpenids: _applicants,
    tripJoinedOpenids: _joinedViaRecruit,
    authorContact: rawAuthorContact,
    applications: _rawApps,
    ...restDoc
  } = doc;

  const extraOwnerFields = {};
  if (isMine) {
    extraOwnerFields.pendingCount = apps.filter((x) => x && x.status === 'pending').length;
    extraOwnerFields.applications = apps.map((x) => {
      const { openid: _oid, ...cleanApp } = x || {};
      return {
        ...cleanApp,
        applicantId: cleanApp.applicantId || makeApplicantId(doc._id, _oid)
      };
    });
  }

  return {
    ...restDoc,
    ...(shouldMask ? { routeText: maskCampusRoute(doc.routeText), maskedForPublic: true } : {}),
    isMine,
    hasApplied,
    myApplyStatus,
    hasAuthorContact,
    ...(canSeeAuthorContact && rawAuthorContact && rawAuthorContact.value
      ? { unlockedAuthorContact: rawAuthorContact }
      : {}),
    ...extraOwnerFields,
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
      let authorContact = null;
      if (payload.authorContact && typeof payload.authorContact === 'object') {
        const rawVal = typeof payload.authorContact.value === 'string' ? payload.authorContact.value.trim() : '';
        if (rawVal) {
          authorContact = sanitizeContact(payload.authorContact);
          if (!authorContact) {
            return { code: 1, message: '联系方式格式不正确（需 2-40 字）', data: null };
          }
        }
      }

      const contentForCheck = [
        title,
        routeText,
        dateText,
        budgetText,
        ...habitTags,
        ...(authorContact ? [authorContact.value, authorContact.note || ''] : [])
      ]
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
        ...(authorContact ? { authorContact } : {}),
        habitTags,
        safetyAgreed: true,
        ...(verifiedTripId ? { tripId: verifiedTripId } : {}),
        applicantOpenids: [],
        applications: [],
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

    // ---- 3. 申请加入招募（进入 pending 待发起人审核，通过后互见联系方式并入队） ----
    if (action === 'apply') {
      const recruitId = typeof payload.recruitId === 'string' ? payload.recruitId.trim() : '';
      if (!recruitId) {
        return { code: 1, message: '缺少 recruitId', data: null };
      }
      const intro = typeof payload.intro === 'string' ? payload.intro.trim().slice(0, 60) : '';
      if (intro.length < 2) {
        return { code: 1, message: '请填写 2-60 字自我介绍', data: null };
      }
      const contact = sanitizeContact(payload.contact);
      if (!contact) {
        return { code: 1, message: '请填写有效的联系方式（微信/QQ/邮箱）', data: null };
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

      const existingApps = getNormalizedApplications(post);
      const existingMine = existingApps.find((item) => item && item.openid === OPENID);
      if (
        existingMine &&
        (existingMine.status === 'pending' || existingMine.status === 'approved')
      ) {
        return {
          code: 0,
          message: 'ok',
          data: {
            post: sanitizeRecruitForViewer(post, viewerIdentity, OPENID),
            joinedTripId: existingMine.status === 'approved' ? post.tripId || null : null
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

      // 申请者自我介绍与联系方式内容安全校验
      const verdict = await checkTextOrReject(
        OPENID,
        [intro, contact.value, contact.note || ''].filter(Boolean).join('\n'),
        3
      );
      if (verdict) {
        return { code: 1, message: verdict, data: null };
      }

      const snap = buildAuthorSnapshot(me, OPENID);
      const timestamp = now();
      const newEntry = {
        applicantId: makeApplicantId(recruitId, OPENID),
        openid: OPENID,
        status: 'pending',
        intro,
        contact,
        nickname: snap.nickname,
        avatarUrl: snap.avatarUrl || '',
        identity: snap.identity,
        schoolDisplay: snap.schoolDisplay || '',
        homeCity: snap.homeCity || '',
        gradeOrRole: snap.gradeOrRole || '',
        ...(snap.sleepStyle ? { sleepStyle: snap.sleepStyle } : {}),
        ...(snap.mbti ? { mbti: snap.mbti } : {}),
        createdAt: timestamp
      };
      const nextApps = existingApps.filter((item) => item && item.openid !== OPENID);
      nextApps.push(newEntry);

      await recruitsCol.doc(recruitId).update({
        data: {
          applications: _.set(nextApps),
          updatedAt: timestamp
        }
      });

      const updated = {
        ...post,
        applications: nextApps,
        updatedAt: timestamp
      };

      // 站内提醒必达 + 即时尝试微信一次性订阅消息通知发起人
      await notifyRecruitEvent({
        targetOpenid: post._openid,
        type: 'recruit_apply',
        title: `「${snap.nickname}」申请加入「${post.title}」`,
        recruitId,
        recruitScope: post.scope,
        tripId: post.tripId,
        pushData: {
          main: `新上车申请：${post.title}`.slice(0, 20),
          dest: post.routeText,
          place: post.dateText,
          note: '打开搭子广场审核并互换联系方式'
        }
      });

      return {
        code: 0,
        message: 'ok',
        data: {
          post: sanitizeRecruitForViewer(updated, viewerIdentity, OPENID),
          joinedTripId: null
        }
      };
    }

    // ---- 3.5 发起人审核申请（approve / reject / remove） ----
    if (action === 'review') {
      const recruitId = typeof payload.recruitId === 'string' ? payload.recruitId.trim() : '';
      const applicantId = typeof payload.applicantId === 'string' ? payload.applicantId.trim() : '';
      const decision = payload.decision;
      if (!recruitId || !applicantId || !['approve', 'reject', 'remove'].includes(decision)) {
        return { code: 1, message: '参数不完整', data: null };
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
        return { code: 1, message: '仅发起人可审核申请', data: null };
      }

      const apps = getNormalizedApplications(post);
      const idx = apps.findIndex((item) => item && item.applicantId === applicantId);
      if (idx < 0) {
        return { code: 1, message: '未找到该申请记录', data: null };
      }
      const target = apps[idx];
      const targetOpenid = target.openid;
      const timestamp = now();

      const currentApproved = apps.filter((item) => item && item.status === 'approved');
      if (decision === 'approve' && target.status !== 'approved') {
        if (currentApproved.length >= (post.needSpots || 1)) {
          return { code: 1, message: '该招募已满员，无法继续通过', data: null };
        }
      }

      const nextStatusForApp = decision === 'approve' ? 'approved' : 'rejected';
      const nextApps = apps.map((item, i) =>
        i === idx ? { ...item, status: nextStatusForApp, reviewedAt: timestamp } : item
      );
      const nextApprovedOpenids = nextApps
        .filter((item) => item && item.status === 'approved' && item.openid)
        .map((item) => item.openid);
      const nextCount = nextApprovedOpenids.length;
      const nextPostStatus =
        post.status === 'closed'
          ? 'closed'
          : nextCount >= (post.needSpots || 1)
            ? 'full'
            : 'open';

      let nextTripJoined = Array.isArray(post.tripJoinedOpenids)
        ? [...post.tripJoinedOpenids]
        : [];

      // 联动关联行程成员
      if (post.tripId && targetOpenid) {
        try {
          const tripRes = await tripsCol.doc(post.tripId).get().catch(() => null);
          const trip = tripRes && tripRes.data;
          if (trip && !trip.deletedAt) {
            const memberOpenids = Array.isArray(trip.memberOpenids) ? trip.memberOpenids : [];
            if (decision === 'approve' && !memberOpenids.includes(targetOpenid)) {
              const nextMembers = [...memberOpenids, targetOpenid];
              await tripsCol.doc(post.tripId).update({
                data: {
                  memberOpenids: _.set(nextMembers),
                  memberCount: nextMembers.length,
                  updatedAt: timestamp
                }
              });
              if (!nextTripJoined.includes(targetOpenid)) {
                nextTripJoined.push(targetOpenid);
              }
            } else if (
              decision === 'remove' &&
              nextTripJoined.includes(targetOpenid) &&
              trip.creatorOpenid !== targetOpenid &&
              memberOpenids.includes(targetOpenid)
            ) {
              const nextMembers = memberOpenids.filter((o) => o !== targetOpenid);
              await tripsCol.doc(post.tripId).update({
                data: {
                  memberOpenids: _.set(nextMembers),
                  memberCount: nextMembers.length,
                  updatedAt: timestamp
                }
              });
              nextTripJoined = nextTripJoined.filter((o) => o !== targetOpenid);
            }
          }
        } catch (e) {
          console.warn('[square.review] 联动更新行程成员失败', post.tripId, e && e.message);
        }
      }

      await recruitsCol.doc(recruitId).update({
        data: {
          applications: _.set(nextApps),
          applicantOpenids: _.set(nextApprovedOpenids),
          tripJoinedOpenids: _.set(nextTripJoined),
          joinedCount: nextCount,
          status: nextPostStatus,
          updatedAt: timestamp
        }
      });

      const updated = {
        ...post,
        applications: nextApps,
        applicantOpenids: nextApprovedOpenids,
        tripJoinedOpenids: nextTripJoined,
        joinedCount: nextCount,
        status: nextPostStatus,
        updatedAt: timestamp
      };

      // 通知申请者
      if (decision === 'approve') {
        await notifyRecruitEvent({
          targetOpenid,
          type: 'recruit_approved',
          title: `上车申请已通过：「${post.title}」`,
          recruitId,
          recruitScope: post.scope,
          tripId: post.tripId,
          pushData: {
            main: `申请已通过：${post.title}`.slice(0, 20),
            dest: post.routeText,
            place: post.dateText,
            note: '已解锁发起人联系方式，快去联系吧'
          }
        });
      } else {
        await notifyRecruitEvent({
          targetOpenid,
          type: 'recruit_rejected',
          title:
            decision === 'remove'
              ? `已被移出招募队伍：「${post.title}」`
              : `本次未能同行：「${post.title}」`,
          recruitId,
          recruitScope: post.scope,
          tripId: post.tripId,
          pushData: {
            main: decision === 'remove' ? '招募队伍变动通知' : '上车申请结果通知',
            dest: post.routeText,
            place: post.dateText,
            note: '去搭子广场看看其他同频伙伴吧'
          }
        });
      }

      return {
        code: 0,
        message: 'ok',
        data: sanitizeRecruitForViewer(updated, viewerIdentity, OPENID)
      };
    }

    // ---- 4. 取消/撤回申请（若已通过且联动加入行程则同步退出） ----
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

      const apps = getNormalizedApplications(post);
      const nextApps = apps.filter((item) => item && item.openid !== OPENID);
      const nextApprovedOpenids = nextApps
        .filter((item) => item && item.status === 'approved' && item.openid)
        .map((item) => item.openid);
      const nextCount = nextApprovedOpenids.length;
      const nextStatus =
        post.status === 'closed'
          ? 'closed'
          : nextCount >= (post.needSpots || 1)
            ? 'full'
            : 'open';
      const syncedAt = now();
      const joinedViaRecruit = Array.isArray(post.tripJoinedOpenids)
        ? post.tripJoinedOpenids.includes(OPENID)
        : false;
      const nextTripJoined = joinedViaRecruit
        ? (post.tripJoinedOpenids || []).filter((o) => o !== OPENID)
        : post.tripJoinedOpenids || [];

      await recruitsCol.doc(recruitId).update({
        data: {
          applications: _.set(nextApps),
          applicantOpenids: _.set(nextApprovedOpenids),
          tripJoinedOpenids: _.set(nextTripJoined),
          joinedCount: nextCount,
          status: nextStatus,
          updatedAt: syncedAt
        }
      });

      if (joinedViaRecruit && post.tripId) {
        try {
          const tripRes = await tripsCol.doc(post.tripId).get().catch(() => null);
          const trip = tripRes && tripRes.data;
          if (trip && !trip.deletedAt && trip.creatorOpenid !== OPENID) {
            const memberOpenids = Array.isArray(trip.memberOpenids) ? trip.memberOpenids : [];
            if (memberOpenids.includes(OPENID)) {
              const nextMembers = memberOpenids.filter((o) => o !== OPENID);
              await tripsCol.doc(post.tripId).update({
                data: {
                  memberOpenids: _.set(nextMembers),
                  memberCount: nextMembers.length,
                  updatedAt: now()
                }
              });
            }
          }
        } catch (e) {
          console.warn('[square.cancelApply] 联动退出行程失败', post.tripId, e && e.message);
        }
      }

      return {
        code: 0,
        message: 'ok',
        data: sanitizeRecruitForViewer(
          {
            ...post,
            applications: nextApps,
            applicantOpenids: nextApprovedOpenids,
            tripJoinedOpenids: nextTripJoined,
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
