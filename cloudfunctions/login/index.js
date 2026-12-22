const cloud = require('wx-server-sdk');
const { checkTextOrReject } = require('./secCheck');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const usersCol = db.collection('users');

/**
 * 自定义标签清洗：字符串 → 去首尾空白 → 限 6 字 → 去重 → 上限 10 个
 * （与前端 interests 页 CUSTOM_TAG_MAX_LEN / CUSTOM_TAG_MAX_COUNT 保持一致）
 */
function sanitizeCustomTags(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const label = raw.trim().slice(0, 6);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
    if (out.length >= 10) break;
  }
  return out;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'login', payload = {} } = event;
  try {
    // ---- 静默登录 ----
    if (action === 'login') {
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      let user;
      if (found.data.length > 0) {
        user = found.data[0];
      } else {
        const now = new Date().toISOString();
        const added = await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            interestTags: [],
            customTags: [],
            createdAt: now
          }
        });
        user = {
          _id: added._id,
          _openid: OPENID,
          nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
          avatarUrl: '',
          interestTags: [],
          customTags: [],
          createdAt: now
        };
      }
      return { code: 0, message: 'ok', data: user };
    }

    // ---- 保存兴趣标签（tags：已选；customTags：自定义字典）----
    if (action === 'saveTags') {
      const tags = Array.isArray(payload.tags) ? payload.tags.slice(0, 20) : [];
      const customTags = sanitizeCustomTags(payload.customTags);
      // ---- 内容安全：自定义标签合并为一次送审（scene 1 资料；清洗后为空则跳过） ----
      if (customTags.length > 0) {
        const verdict = await checkTextOrReject(OPENID, customTags.join('\n'), 1);
        if (verdict) return { code: 1, message: verdict, data: null };
      }
      const patch = { interestTags: tags, customTags };
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      if (found.data.length === 0) {
        // 兜底：未经过 login 建档时直接保存也不丢数据（upsert）
        await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            ...patch,
            createdAt: new Date().toISOString()
          }
        });
      } else {
        await usersCol.where({ _openid: OPENID }).update({ data: patch });
      }
      const after = await usersCol.where({ _openid: OPENID }).limit(1).get();
      return { code: 0, message: 'ok', data: after.data[0] || null };
    }

    // ---- 拉黑 / 取消拉黑（users.blockedOpenids：上限 100，不能拉黑自己）----
    if (action === 'blockUser' || action === 'unblockUser') {
      const MAX_BLOCKED = 100;
      const targetOpenid = typeof payload.targetOpenid === 'string' ? payload.targetOpenid.trim() : '';
      if (!targetOpenid) return { code: 1, message: '缺少 targetOpenid', data: null };
      if (targetOpenid === OPENID) return { code: 1, message: '不能拉黑自己', data: null };
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const me = found.data[0];
      const prev = me && Array.isArray(me.blockedOpenids) ? me.blockedOpenids : [];
      let blockedOpenids;
      if (action === 'blockUser') {
        // 已在黑名单则幂等返回；超出上限淘汰最早加入的
        blockedOpenids = prev.includes(targetOpenid)
          ? prev
          : [...prev, targetOpenid].slice(-MAX_BLOCKED);
      } else {
        blockedOpenids = prev.filter((o) => o !== targetOpenid);
      }
      if (found.data.length === 0) {
        // 兜底：未经过 login 建档时直接拉黑也不丢数据（upsert，与 saveTags 一致）
        await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            blockedOpenids,
            createdAt: new Date().toISOString()
          }
        });
      } else {
        await usersCol.where({ _openid: OPENID }).update({ data: { blockedOpenids } });
      }
      const after = await usersCol.where({ _openid: OPENID }).limit(1).get();
      return { code: 0, message: 'ok', data: after.data[0] || null };
    }

    // ---- 保存旅行偏好档案（pace/budgetLevel/travelStyle 必填，companion/校园设置可选，dietary/avoid 短文本数组）----
    if (action === 'updateTravelProfile') {
      const PACES = ['relaxed', 'moderate', 'intense'];
      const STYLES = ['self_drive', 'car_free'];
      const COMPANIONS = ['solo', 'couple', 'family_kids', 'family_elder', 'friends', 'roommates', 'club'];
      const DORM_CURFEWS = ['none', '22:30', '23:00', '23:30'];
      // ---- 枚举校验（预定义枚举 + 短文本，无自由长文本；R5 §5.5 未要求内容安全送审）----
      if (!PACES.includes(payload.pace) || !STYLES.includes(payload.travelStyle)) {
        return { code: 1, message: '偏好参数不完整', data: null };
      }
      if (payload.companion !== undefined && !COMPANIONS.includes(payload.companion)) {
        return { code: 1, message: '偏好参数不合法', data: null };
      }
      if (payload.campusCity !== undefined && typeof payload.campusCity !== 'string') {
        return { code: 1, message: '偏好参数不合法', data: null };
      }
      const campusCity = typeof payload.campusCity === 'string' ? payload.campusCity.trim().slice(0, 12) : '';
      if (payload.hasStudentId !== undefined && typeof payload.hasStudentId !== 'boolean') {
        return { code: 1, message: '偏好参数不合法', data: null };
      }
      const hasStudentId = payload.hasStudentId === undefined ? true : payload.hasStudentId;
      if (payload.dormCurfew !== undefined && !DORM_CURFEWS.includes(payload.dormCurfew)) {
        return { code: 1, message: '偏好参数不合法', data: null };
      }
      const ALLOWED_BUDGETS = ['极限特种兵', '学生穷游', '经济穷游', '舒适出行'];
      const LEGACY_BUDGET_MAP = { 轻奢度假: '舒适出行', 不设上限: '舒适出行' };
      const rawBudget = typeof payload.budgetLevel === 'string' ? payload.budgetLevel.trim() : '';
      const budgetLevel = LEGACY_BUDGET_MAP[rawBudget] || rawBudget;
      if (!ALLOWED_BUDGETS.includes(budgetLevel)) {
        return { code: 1, message: '预算档位不合法', data: null };
      }
      /**
       * 饮食/排除项清洗：字符串数组 → 去首尾空白 → 限 12 字 → 去重 → 上限 10 个
       * （与前端 travel-profile 页 DIETARY_MAX_LEN / DIETARY_MAX_COUNT 保持一致）
       */
      const sanitizeShortList = (input) => {
        if (!Array.isArray(input)) return null;
        const seen = new Set();
        const out = [];
        for (const raw of input) {
          if (typeof raw !== 'string') continue;
          const label = raw.trim().slice(0, 12);
          if (!label || seen.has(label)) continue;
          seen.add(label);
          out.push(label);
          if (out.length >= 10) break;
        }
        return out;
      };
      const dietary = sanitizeShortList(payload.dietary === undefined ? [] : payload.dietary);
      const avoid = sanitizeShortList(payload.avoid === undefined ? [] : payload.avoid);
      if (dietary === null || avoid === null) {
        return { code: 1, message: '偏好参数不合法', data: null };
      }
      const travelProfile = {
        pace: payload.pace,
        budgetLevel,
        travelStyle: payload.travelStyle,
        ...(payload.companion ? { companion: payload.companion } : {}),
        ...(campusCity ? { campusCity } : {}),
        hasStudentId,
        ...(payload.dormCurfew ? { dormCurfew: payload.dormCurfew } : {}),
        dietary,
        avoid,
        updatedAt: new Date().toISOString()
      };
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      if (found.data.length === 0) {
        // 兜底：未经过 login 建档时直接保存也不丢数据（upsert，与 saveTags 一致）
        await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            travelProfile,
            createdAt: new Date().toISOString()
          }
        });
      } else {
        await usersCol.where({ _openid: OPENID }).update({ data: { travelProfile } });
      }
      const after = await usersCol.where({ _openid: OPENID }).limit(1).get();
      return { code: 0, message: 'ok', data: after.data[0] || null };
    }

    // ---- 更新资料 ----
    if (action === 'updateProfile') {
      const patch = {};
      // ---- 内容安全：昵称送审（scene 1 资料） ----
      if (payload.nickname) {
        const nickname = String(payload.nickname).slice(0, 20);
        const verdict = await checkTextOrReject(OPENID, nickname, 1);
        if (verdict) return { code: 1, message: verdict, data: null };
        patch.nickname = nickname;
      }
      if (payload.avatarUrl) patch.avatarUrl = String(payload.avatarUrl);
      await usersCol.where({ _openid: OPENID }).update({ data: patch });
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      return { code: 0, message: 'ok', data: found.data[0] || null };
    }

    // ---- 订阅消息授权记账（templates：逻辑模板键，服务端白名单过滤）----
    if (action === 'recordSubscribe') {
      const SUBSCRIBE_KEYS = ['tripRemind', 'voteClosed'];
      const requested = Array.isArray(payload.templates) ? payload.templates : [];
      const recorded = SUBSCRIBE_KEYS.filter((key) => requested.includes(key));
      if (recorded.length === 0) {
        return { code: 0, message: 'ok', data: { recorded: [] } };
      }
      const now = new Date().toISOString();
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const prevSubscribe = (found.data[0] && found.data[0].subscribe) || {};
      // 读改写整体覆盖 subscribe：白名单命中键次数 +1，其余键原样保留（嵌套缺失路径不能用 _.inc）
      const subscribe = {};
      for (const key of SUBSCRIBE_KEYS) {
        if (recorded.includes(key)) {
          const prev = prevSubscribe[key];
          subscribe[key] = { count: ((prev && prev.count) || 0) + 1, updatedAt: now };
        } else if (prevSubscribe[key]) {
          subscribe[key] = prevSubscribe[key];
        }
      }
      if (found.data.length === 0) {
        // 兜底：未经过 login 建档时直接记账也不丢数据（upsert，与 saveTags 一致）
        await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            subscribe,
            createdAt: now
          }
        });
      } else {
        await usersCol.where({ _openid: OPENID }).update({ data: { subscribe } });
      }
      return { code: 0, message: 'ok', data: { recorded } };
    }

    // ---- 保存身份分流与个人社交名片（Stage 4：纯自主选择，无官方认证）----
    if (action === 'updateSocialProfile') {
      const IDENTITIES = ['student', 'public'];
      const SLEEP_STYLES = ['early', 'balanced', 'late'];
      if (!IDENTITIES.includes(payload.identity)) {
        return { code: 1, message: '身份参数不合法', data: null };
      }
      const onboardingDone = typeof payload.onboardingDone === 'boolean' ? payload.onboardingDone : true;

      if (
        payload.socialProfile !== undefined &&
        payload.socialProfile !== null &&
        (typeof payload.socialProfile !== 'object' || Array.isArray(payload.socialProfile))
      ) {
        return { code: 1, message: '参数不合法', data: null };
      }
      if (
        payload.privacy !== undefined &&
        payload.privacy !== null &&
        (typeof payload.privacy !== 'object' || Array.isArray(payload.privacy))
      ) {
        return { code: 1, message: '参数不合法', data: null };
      }

      const rawProfile = payload.socialProfile || {};
      const university =
        typeof rawProfile.university === 'string' ? rawProfile.university.trim().slice(0, 24) : '';
      const homeCity =
        typeof rawProfile.homeCity === 'string' ? rawProfile.homeCity.trim().slice(0, 16) : '';
      // 禁止注入/落库特定禁用身份词（与前端铁律一致）
      const gradeOrRole =
        typeof rawProfile.gradeOrRole === 'string'
          ? rawProfile.gradeOrRole.trim().replace(/\u5728\u6821\u751f/g, '').trim().slice(0, 16)
          : '';

      let sleepStyle = '';
      if (rawProfile.sleepStyle !== undefined && rawProfile.sleepStyle !== null && rawProfile.sleepStyle !== '') {
        if (typeof rawProfile.sleepStyle !== 'string') {
          return { code: 1, message: '参数不合法', data: null };
        }
        const trimmedSleep = rawProfile.sleepStyle.trim();
        if (trimmedSleep) {
          if (!SLEEP_STYLES.includes(trimmedSleep)) {
            return { code: 1, message: '参数不合法', data: null };
          }
          sleepStyle = trimmedSleep;
        }
      }

      let mbti = '';
      if (rawProfile.mbti !== undefined && rawProfile.mbti !== null && rawProfile.mbti !== '') {
        if (typeof rawProfile.mbti !== 'string') {
          return { code: 1, message: '参数不合法', data: null };
        }
        const cleanedMbti = rawProfile.mbti.trim().toUpperCase();
        if (cleanedMbti) {
          if (!/^[EI][NS][FT][JP]$/.test(cleanedMbti)) {
            return { code: 1, message: '参数不合法', data: null };
          }
          mbti = cleanedMbti;
        }
      }

      const rawPrivacy = payload.privacy || {};
      const privacy = {
        hideSchoolFull: Boolean(rawPrivacy.hideSchoolFull),
        teammatesOnly: Boolean(rawPrivacy.teammatesOnly)
      };

      const socialProfile = {
        ...(university ? { university } : {}),
        ...(homeCity ? { homeCity } : {}),
        ...(gradeOrRole ? { gradeOrRole } : {}),
        ...(sleepStyle ? { sleepStyle } : {}),
        ...(mbti ? { mbti } : {})
      };

      // 内容安全：非空文本字段合并一次送审（scene 1 资料）
      const combined = [university, homeCity, gradeOrRole].filter(Boolean).join('\n');
      if (combined) {
        const verdict = await checkTextOrReject(OPENID, combined, 1);
        if (verdict) return { code: 1, message: verdict, data: null };
      }

      const now = new Date().toISOString();
      const found = await usersCol.where({ _openid: OPENID }).limit(1).get();
      if (found.data.length === 0) {
        await usersCol.add({
          data: {
            _openid: OPENID,
            nickname: `旅行家${OPENID.slice(-4, OPENID.length)}`,
            avatarUrl: '',
            interestTags: [],
            customTags: [],
            identity: payload.identity,
            onboardingDone,
            socialProfile,
            privacy,
            createdAt: now
          }
        });
      } else {
        const updateData = {
          identity: payload.identity,
          onboardingDone
        };
        if (payload.socialProfile !== undefined || !found.data[0].socialProfile) {
          updateData.socialProfile = _.set(socialProfile);
        }
        if (payload.privacy !== undefined || !found.data[0].privacy) {
          updateData.privacy = _.set(privacy);
        }
        await usersCol.where({ _openid: OPENID }).update({ data: updateData });
      }

      const after = await usersCol.where({ _openid: OPENID }).limit(1).get();
      const latestUser = after.data[0] || null;

      // 异步最佳努力同步：刷新用户名下仍可见（open / full）recruits 的 authorSnapshot；切为大众时关闭校内招募
      if (latestUser) {
        try {
          const sp = latestUser.socialProfile || {};
          const priv = latestUser.privacy || {};
          const nextIdentity = latestUser.identity === 'student' ? 'student' : 'public';
          const resolvedHomeCity = sp.homeCity || '';
          const schoolDisplay =
            nextIdentity === 'student' && sp.university
              ? priv.hideSchoolFull
                ? `${resolvedHomeCity || '同城'}高校`
                : sp.university
              : '';
          const authorSnapshot = {
            openid: OPENID,
            nickname: latestUser.nickname || '',
            avatarUrl: latestUser.avatarUrl || '',
            identity: nextIdentity,
            schoolDisplay,
            homeCity: resolvedHomeCity,
            gradeOrRole: sp.gradeOrRole || '',
            ...(sp.sleepStyle ? { sleepStyle: sp.sleepStyle } : {}),
            ...(sp.mbti ? { mbti: sp.mbti } : {}),
            ...(Array.isArray(latestUser.interestTags) ? { interestTags: latestUser.interestTags } : {}),
            ...(latestUser.travelProfile && latestUser.travelProfile.budgetLevel
              ? { budgetLevel: latestUser.travelProfile.budgetLevel }
              : {}),
            ...(latestUser.trustProfile ? { trustProfile: latestUser.trustProfile } : {})
          };
          await db
            .collection('recruits')
            .where({ _openid: OPENID, status: _.in(['open', 'full']) })
            .update({ data: { authorSnapshot: _.set(authorSnapshot) } });
          if (nextIdentity !== 'student') {
            await db
              .collection('recruits')
              .where({ _openid: OPENID, scope: 'campus', status: _.in(['open', 'full']) })
              .update({ data: { status: 'closed', updatedAt: now } });
          }
        } catch (syncErr) {
          console.warn(
            '[login.updateSocialProfile] 同步 recruits authorSnapshot 失败',
            (syncErr && syncErr.message) || syncErr
          );
        }
      }

      return { code: 0, message: 'ok', data: latestUser };
    }

    return { code: 1, message: `未知 action: ${action}`, data: null };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
