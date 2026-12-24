// ============================================
// Mock：square 云函数（list / create / apply / cancelApply / close）
// 纯函数 maskCampusRoute / sanitizeRecruitForViewer 同步导出供单测复用
// ============================================
import dayjs from 'dayjs';
import { ME, USERS, TRIPS, REMINDERS } from './_db';
import { avatar } from '@/utils/constants';
import type {
  ContactChannel,
  CreateRecruitPayload,
  RecruitApplicationView,
  RecruitAuthorSnapshot,
  RecruitCategory,
  RecruitContact,
  RecruitPost,
  RecruitScope,
  RoomGenderRule,
  User,
  UserIdentity
} from '@/types';

interface StoredApplication extends RecruitApplicationView {
  openid: string;
}

/** Mock 内部存储结构（包含敏感 openid 与入队来源追踪，对外返回前剥离） */
export interface StoredRecruitPost extends RecruitPost {
  _openid: string;
  applicantOpenids: string[];
  tripJoinedOpenids?: string[];
  authorContact?: RecruitContact;
  applications?: StoredApplication[];
}

const CONTACT_CHANNELS: ContactChannel[] = ['wechat', 'qq', 'email'];

function makeMockApplicantId(recruitId: string, openid: string): string {
  const s = `${recruitId}:${openid}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `a${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function sanitizeContact(raw: any): RecruitContact | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!CONTACT_CHANNELS.includes(raw.channel)) return null;
  const value = typeof raw.value === 'string' ? raw.value.trim().slice(0, 40) : '';
  if (value.length < 2) return null;
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 30) : '';
  return note ? { channel: raw.channel, value, note } : { channel: raw.channel, value };
}

function getNormalizedApps(post: StoredRecruitPost): StoredApplication[] {
  if (Array.isArray(post.applications)) return post.applications;
  return (post.applicantOpenids || []).map((oid) => ({
    applicantId: makeMockApplicantId(post._id, oid),
    openid: oid,
    status: 'approved',
    intro: '',
    nickname: USERS.find((u) => u._openid === oid)?.nickname || `旅行家${oid.slice(-4)}`,
    identity: post.scope === 'campus' ? 'student' : 'public',
    createdAt: post.createdAt
  }));
}

function pushMockReminder(opts: {
  targetOpenid: string;
  type: 'recruit_apply' | 'recruit_approved' | 'recruit_rejected';
  title: string;
  recruitId: string;
  recruitScope: RecruitScope;
  tripId?: string;
}) {
  REMINDERS.unshift({
    _id: `rem_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    tripId: opts.tripId || '',
    recruitId: opts.recruitId,
    recruitScope: opts.recruitScope,
    type: opts.type,
    title: opts.title,
    fireAt: dayjs().toISOString(),
    targetOpenids: [opts.targetOpenid],
    readBy: [],
    createdAt: dayjs().toISOString()
  });
}

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 280): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

const VALID_CATEGORIES: RecruitCategory[] = ['carpool', 'room', 'trip'];
const VALID_ROOM_RULES: RoomGenderRule[] = ['same_gender', 'campus_same_gender', 'any'];

/**
 * 校内脱敏校名：无校名返回空串；开启 hideFull 时脱敏为「{city}高校」
 */
function maskSchoolName(university?: string, homeCity?: string, hideFull?: boolean): string {
  const name = typeof university === 'string' ? university.trim() : '';
  if (!name) return '';
  if (hideFull) {
    return `${homeCity || '同城'}高校`;
  }
  return name;
}

/**
 * 非学生浏览校内招募时，脱敏精确车次、校门/楼栋及数字门牌，保留城市与大方向
 * （与 cloudfunctions/square/index.js maskCampusRoute 正则同源）
 */
export function maskCampusRoute(routeText: string): string {
  if (!routeText) return '';
  return routeText
    .replace(/[GDZTCKY]\d{1,4}/gi, '约定班次')
    .replace(/([东西南北中]|\d+号?)(校?门|宿舍|公寓|楼|校区)/g, '校园集合点')
    .replace(/\d+\s*(号院|号楼|栋|单元|室|弄|巷|号(?!线))/g, '集合点')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 视角脱敏与隐私裁剪（P1-3 / P2-6 + 联系方式交换）：
 * - 非学生查看校内圈且非本人时，脱敏路线与校名
 * - 所有场景均剥离 _openid / applicantOpenids / tripJoinedOpenids / applications[].openid / authorContact / authorSnapshot.openid
 * - 发起人联系方式仅在 isMine || myApplyStatus === 'approved' 时以 unlockedAuthorContact 下发
 * - applications 与 pendingCount 仅发起人可见
 */
export function sanitizeRecruitForViewer(
  post: RecruitPost,
  viewerIdentity: UserIdentity,
  viewerOpenid: string
): RecruitPost {
  const stored = post as StoredRecruitPost;
  const isMine = Boolean(viewerOpenid && stored._openid === viewerOpenid);
  const apps = getNormalizedApps(stored);
  const myApp = viewerOpenid ? apps.find((item) => item.openid === viewerOpenid) : null;
  const myApplyStatus = myApp ? myApp.status : 'none';
  const hasApplied = myApplyStatus === 'pending' || myApplyStatus === 'approved';
  const hasAuthorContact = Boolean(stored.authorContact && stored.authorContact.value);
  const canSeeAuthorContact = isMine || myApplyStatus === 'approved';

  const { openid: _snapOpenid, ...cleanSnap } = (stored.authorSnapshot || {}) as RecruitAuthorSnapshot;
  const shouldMask = stored.scope === 'campus' && viewerIdentity !== 'student' && !isMine;
  const {
    _openid: _authorOpenid,
    applicantOpenids: _applicants,
    tripJoinedOpenids: _joinedViaRecruit,
    authorContact: rawAuthorContact,
    applications: _rawApps,
    ...restPost
  } = stored;

  const extraOwnerFields: Partial<RecruitPost> = {};
  if (isMine) {
    extraOwnerFields.pendingCount = apps.filter((x) => x.status === 'pending').length;
    extraOwnerFields.applications = apps.map(({ openid: _oid, ...cleanApp }) => cleanApp);
  }

  return {
    ...restPost,
    ...(shouldMask ? { routeText: maskCampusRoute(stored.routeText), maskedForPublic: true } : {}),
    isMine,
    hasApplied,
    myApplyStatus,
    hasAuthorContact,
    ...(canSeeAuthorContact && rawAuthorContact ? { unlockedAuthorContact: rawAuthorContact } : {}),
    ...extraOwnerFields,
    authorSnapshot: shouldMask
      ? {
          ...cleanSnap,
          schoolDisplay: `${cleanSnap.homeCity || '同城'}高校`
        }
      : cleanSnap
  };
}

const isoOffset = (offsetHours: number) =>
  dayjs().add(offsetHours, 'hour').toISOString();

const u2 = USERS[1];
const u3 = USERS[2];
const u4 = USERS[3];
const u5 = USERS[4];
const u6 = USERS[5];
const u7 = USERS[6];

export const RECRUITS: StoredRecruitPost[] = [
  // ---------- 校内圈（campus）----------
  {
    _id: 't_nj_carpool',
    _openid: 'mock_u2',
    scope: 'campus',
    category: 'carpool',
    title: '周五返校/去程拼车 · 仙林大学城方向',
    routeText: 'G7008 南京南站 → 仙林大学城2号门',
    dateText: '本周五 18:30',
    needSpots: 3,
    joinedCount: 1,
    budgetText: '油费过路 AA 约 25 元/人',
    habitTags: ['准时不鸽', '少行李', '可聊行程'],
    safetyAgreed: true,
    authorContact: { channel: 'wechat', value: 'ache_nj2026', note: '备注南站拼车' },
    applicantOpenids: ['mock_u3'],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u2',
      nickname: u2?.nickname || '阿澈',
      avatarUrl: u2?.avatarUrl || avatar(91),
      identity: u2?.identity || 'student',
      schoolDisplay: u2?.socialProfile?.university || '南京大学',
      homeCity: u2?.socialProfile?.homeCity || '南京',
      gradeOrRole: u2?.socialProfile?.gradeOrRole || '大三 · 本科',
      sleepStyle: u2?.socialProfile?.sleepStyle || 'balanced',
      mbti: u2?.socialProfile?.mbti || 'ENFP',
      interestTags: u2?.interestTags || ['自然风光', '徒步登山', '露营星空'],
      budgetLevel: u2?.travelProfile?.budgetLevel || '学生穷游',
      trustProfile: u2?.trustProfile
    },
    createdAt: isoOffset(-6),
    updatedAt: isoOffset(-4)
  },
  {
    _id: 't_qc_room',
    _openid: 'mock_u5',
    scope: 'campus',
    category: 'room',
    title: '青城山脚青旅四人间拼房',
    routeText: '成都犀浦站 → 青城山镇建福路青年旅舍',
    dateText: '本周末 2天1晚',
    needSpots: 2,
    joinedCount: 1,
    budgetText: '人均 85 元/晚',
    roomGenderRule: 'same_gender',
    habitTags: ['早睡安静', '不打鼾', '爱干净'],
    safetyAgreed: true,
    applicantOpenids: ['mock_u3'],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u5',
      nickname: u5?.nickname || '桃子',
      avatarUrl: u5?.avatarUrl || avatar(1027),
      identity: u5?.identity || 'student',
      schoolDisplay: u5?.socialProfile?.university || '四川大学',
      homeCity: u5?.socialProfile?.homeCity || '成都',
      gradeOrRole: u5?.socialProfile?.gradeOrRole || '研一 · 硕士',
      sleepStyle: u5?.socialProfile?.sleepStyle || 'early',
      mbti: u5?.socialProfile?.mbti || 'INFJ',
      interestTags: u5?.interestTags || ['海岛度假', '温泉疗愈', '亲子同游'],
      budgetLevel: u5?.travelProfile?.budgetLevel || '经济穷游',
      trustProfile: u5?.trustProfile
    },
    createdAt: isoOffset(-12),
    updatedAt: isoOffset(-10)
  },
  {
    _id: 't_nj_weekend_join',
    _openid: 'mock_u3',
    scope: 'campus',
    category: 'trip',
    title: '南京周末2日同行 · 先锋书店与老门东',
    routeText: '五台山先锋书店 → 颐和路 → 老门东',
    dateText: '下周六至周日',
    needSpots: 4,
    joinedCount: 2,
    budgetText: '人均 350 元',
    habitTags: ['学生证半价', '慢节奏', '喜欢拍照'],
    safetyAgreed: true,
    tripId: 't_weekend_nj',
    applicantOpenids: ['mock_u2', 'mock_u4'],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u3',
      nickname: u3?.nickname || '泡泡',
      avatarUrl: u3?.avatarUrl || avatar(177),
      identity: u3?.identity || 'student',
      schoolDisplay: u3?.socialProfile?.university || '南京师范大学',
      homeCity: u3?.socialProfile?.homeCity || '南京',
      gradeOrRole: u3?.socialProfile?.gradeOrRole || '大四 · 本科',
      sleepStyle: u3?.socialProfile?.sleepStyle || 'late',
      mbti: u3?.socialProfile?.mbti || 'ISFP',
      interestTags: u3?.interestTags || ['美食寻味', '摄影出片', '小众秘境'],
      budgetLevel: u3?.travelProfile?.budgetLevel || '学生穷游',
      trustProfile: u3?.trustProfile
    },
    createdAt: isoOffset(-18),
    updatedAt: isoOffset(-14)
  },

  // ---------- 社会圈（public）----------
  {
    _id: 't_pub_chuanxi',
    _openid: 'mock_u6',
    scope: 'public',
    category: 'carpool',
    title: '川西小环线拼车 · 康定与海螺沟',
    routeText: '成都茶店子 → 康定 → 磨西古镇',
    dateText: '近期 4天3晚',
    needSpots: 3,
    joinedCount: 1,
    budgetText: '油费过路 AA 约 420 元/人',
    habitTags: ['老司机带路', '不赶夜路', '随停拍雪山'],
    safetyAgreed: true,
    authorContact: { channel: 'wechat', value: 'linye_roadtrip', note: '备注川西拼车' },
    applicantOpenids: ['mock_u4'],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u6',
      nickname: u6?.nickname || '林野',
      avatarUrl: u6?.avatarUrl || avatar(1005),
      identity: u6?.identity || 'public',
      schoolDisplay: '',
      homeCity: u6?.socialProfile?.homeCity || '成都',
      gradeOrRole: u6?.socialProfile?.gradeOrRole || '户外领队',
      sleepStyle: u6?.socialProfile?.sleepStyle || 'early',
      mbti: u6?.socialProfile?.mbti || 'ENTJ',
      interestTags: u6?.interestTags || ['自然风光', '徒步登山', '摄影出片'],
      budgetLevel: u6?.travelProfile?.budgetLevel || '舒适出行',
      trustProfile: u6?.trustProfile
    },
    createdAt: isoOffset(-24),
    updatedAt: isoOffset(-20)
  },
  {
    _id: 't_pub_qingdao',
    _openid: 'mock_u7',
    scope: 'public',
    category: 'room',
    title: '青岛石老人海边双床拼房',
    routeText: '青岛栈桥 → 八大关 → 石老人海滨浴场',
    dateText: '下月第一个周末',
    needSpots: 1,
    joinedCount: 0,
    budgetText: '均摊 190 元/晚',
    roomGenderRule: 'same_gender',
    habitTags: ['无烟房', '作息规律', '好沟通'],
    safetyAgreed: true,
    applicantOpenids: [],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u7',
      nickname: u7?.nickname || '知夏',
      avatarUrl: u7?.avatarUrl || avatar(1011),
      identity: u7?.identity || 'public',
      schoolDisplay: '',
      homeCity: u7?.socialProfile?.homeCity || '青岛',
      gradeOrRole: u7?.socialProfile?.gradeOrRole || '品牌设计师',
      sleepStyle: u7?.socialProfile?.sleepStyle || 'balanced',
      mbti: u7?.socialProfile?.mbti || 'INFP',
      interestTags: u7?.interestTags || ['海岛度假', '美食寻味', '城市漫游'],
      budgetLevel: u7?.travelProfile?.budgetLevel || '舒适出行',
      trustProfile: u7?.trustProfile
    },
    createdAt: isoOffset(-30),
    updatedAt: isoOffset(-28)
  },
  {
    _id: 't_pub_quanzhou',
    _openid: 'mock_u4',
    scope: 'public',
    category: 'trip',
    title: '泉州古城人文扫街 · 美食同行',
    routeText: '开元寺 → 西街 → 浔埔村 → 洛伽寺',
    dateText: '月底 3天2晚',
    needSpots: 3,
    joinedCount: 1,
    budgetText: '人均 600 元（不含大交通）',
    habitTags: ['人文摄影', '夜市觅食', 'AA明晰'],
    safetyAgreed: true,
    applicantOpenids: ['mock_u3'],
    status: 'open',
    authorSnapshot: {
      openid: 'mock_u4',
      nickname: u4?.nickname || '老白',
      avatarUrl: u4?.avatarUrl || avatar(338),
      identity: u4?.identity || 'public',
      schoolDisplay: '',
      homeCity: u4?.socialProfile?.homeCity || '厦门',
      gradeOrRole: u4?.socialProfile?.gradeOrRole || '自由摄影师',
      sleepStyle: u4?.socialProfile?.sleepStyle || 'late',
      mbti: u4?.socialProfile?.mbti || 'INTP',
      interestTags: u4?.interestTags || ['人文古迹', '博物馆控', '夜市烟火气'],
      budgetLevel: u4?.travelProfile?.budgetLevel || '经济穷游',
      trustProfile: u4?.trustProfile
    },
    createdAt: isoOffset(-36),
    updatedAt: isoOffset(-32)
  }
];

function buildAuthorSnapshotForMe(identity: UserIdentity): RecruitAuthorSnapshot {
  const homeCity = ME.socialProfile?.homeCity || ME.travelProfile?.campusCity || '';
  const schoolDisplay =
    identity === 'student'
      ? maskSchoolName(ME.socialProfile?.university, homeCity, ME.privacy?.hideSchoolFull)
      : '';
  return {
    openid: ME._openid,
    nickname: ME.nickname,
    avatarUrl: ME.avatarUrl,
    identity,
    schoolDisplay,
    homeCity,
    gradeOrRole: ME.socialProfile?.gradeOrRole || '',
    sleepStyle: ME.socialProfile?.sleepStyle,
    mbti: ME.socialProfile?.mbti,
    interestTags: [...(ME.interestTags || [])],
    budgetLevel: ME.travelProfile?.budgetLevel,
    trustProfile: ME.trustProfile
  };
}

/** 身份或隐私变更时同步名下 open/full 招募作者快照（P2-2） */
export function syncAuthorRecruitsInMock(user: User): void {
  const identity: UserIdentity = user.identity === 'student' ? 'student' : 'public';
  const homeCity = user.socialProfile?.homeCity || user.travelProfile?.campusCity || '';
  const schoolDisplay =
    identity === 'student'
      ? maskSchoolName(user.socialProfile?.university, homeCity, user.privacy?.hideSchoolFull)
      : '';
  const nextSnap: RecruitAuthorSnapshot = {
    openid: user._openid,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    identity,
    schoolDisplay,
    homeCity,
    gradeOrRole: user.socialProfile?.gradeOrRole || '',
    sleepStyle: user.socialProfile?.sleepStyle,
    mbti: user.socialProfile?.mbti,
    interestTags: [...(user.interestTags || [])],
    budgetLevel: user.travelProfile?.budgetLevel,
    trustProfile: user.trustProfile
  };
  const now = dayjs().toISOString();
  RECRUITS.forEach((item) => {
    if (item._openid !== user._openid) return;
    if (item.status !== 'open' && item.status !== 'full') return;
    item.authorSnapshot = { ...nextSnap };
    if (identity !== 'student' && item.scope === 'campus') {
      item.status = 'closed';
      item.updatedAt = now;
    }
  });
}

export default function squareHandler(data: Payload) {
  const action = data?.action;
  const p = (data?.payload || {}) as Record<string, any>;
  const viewerIdentity: UserIdentity = ME.identity || 'public';
  const blocked = Array.isArray(ME.blockedOpenids) ? ME.blockedOpenids : [];

  switch (action) {
    case 'list': {
      const scope = p.scope as RecruitScope | undefined;
      const category = p.category as RecruitCategory | undefined;
      const keyword = typeof p.keyword === 'string' ? p.keyword.trim().toLowerCase() : '';
      const limit = typeof p.limit === 'number' && p.limit > 0 ? Math.min(p.limit, 100) : 50;

      // counts 在 category / keyword 过滤前统计全量未关闭且未被拉黑的招募（与云端 square.list 同口径）
      const activeBase = RECRUITS.filter((item) => {
        if (item.status === 'closed') return false;
        if (blocked.includes(item._openid)) return false;
        return true;
      });

      const counts = {
        campus: activeBase.filter((item) => item.scope === 'campus').length,
        public: activeBase.filter((item) => item.scope === 'public').length
      };

      const filtered = activeBase
        .filter((item) => {
          if (scope === 'campus' || scope === 'public') {
            if (item.scope !== scope) return false;
          }
          if (category && VALID_CATEGORIES.includes(category) && item.category !== category) {
            return false;
          }
          if (keyword) {
            const haystack = `${item.title} ${item.routeText} ${item.dateText}`.toLowerCase();
            if (!haystack.includes(keyword)) return false;
          }
          return true;
        })
        .slice(0, limit)
        .map((item) => sanitizeRecruitForViewer(item, viewerIdentity, ME._openid));

      return delay({
        list: filtered,
        counts,
        viewerIdentity
      });
    }

    case 'create': {
      const payload = p as Partial<CreateRecruitPayload>;
      if (payload.safetyAgreed !== true) {
        throw new Error('请先确认安全须知');
      }
      if (!payload.category || !VALID_CATEGORIES.includes(payload.category)) {
        throw new Error('请选择招募分类');
      }
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      const routeText = typeof payload.routeText === 'string' ? payload.routeText.trim() : '';
      const dateText = typeof payload.dateText === 'string' ? payload.dateText.trim() : '';
      const needSpots = Number(payload.needSpots);

      if (title.length < 2 || title.length > 40) {
        throw new Error('标题需为 2-40 字');
      }
      if (routeText.length < 2 || routeText.length > 60) {
        throw new Error('路线或地点需为 2-60 字');
      }
      if (dateText.length < 2 || dateText.length > 30) {
        throw new Error('时间说明需为 2-30 字');
      }
      if (!Number.isInteger(needSpots) || needSpots < 1 || needSpots > 12) {
        throw new Error('招募人数需为 1-12 的整数');
      }
      if (payload.scope === 'campus' && viewerIdentity !== 'student') {
        throw new Error('校内圈仅限高校学生身份发布');
      }

      const scope: RecruitScope =
        viewerIdentity === 'student'
          ? payload.scope === 'public'
            ? 'public'
            : 'campus'
          : 'public';

      let roomGenderRule: RoomGenderRule | undefined;
      if (payload.roomGenderRule !== undefined) {
        if (!VALID_ROOM_RULES.includes(payload.roomGenderRule)) {
          throw new Error('拼房偏好参数不合法');
        }
        roomGenderRule = payload.roomGenderRule;
      }

      let tripId: string | undefined;
      if (typeof payload.tripId === 'string' && payload.tripId.trim()) {
        const candidateId = payload.tripId.trim();
        const trip = TRIPS.find((t) => t._id === candidateId && !t.deletedAt);
        if (!trip) {
          throw new Error('关联行程不存在');
        }
        if (!trip.memberOpenids.includes(ME._openid)) {
          throw new Error('仅行程成员可关联招募');
        }
        tripId = trip._id;
      }

      const habitTags = Array.isArray(payload.habitTags)
        ? payload.habitTags
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 12))
            .slice(0, 8)
        : [];

      let authorContact: RecruitContact | undefined;
      if (payload.authorContact && typeof payload.authorContact === 'object') {
        const rawVal = typeof payload.authorContact.value === 'string' ? payload.authorContact.value.trim() : '';
        if (rawVal) {
          const cleaned = sanitizeContact(payload.authorContact);
          if (!cleaned) throw new Error('联系方式格式不正确（需 2-40 字）');
          authorContact = cleaned;
        }
      }

      const now = dayjs().toISOString();
      const created: StoredRecruitPost = {
        _id: `rec_${Date.now()}`,
        _openid: ME._openid,
        scope,
        category: payload.category,
        title,
        routeText,
        dateText,
        needSpots,
        joinedCount: 0,
        ...(typeof payload.budgetText === 'string' && payload.budgetText.trim()
          ? { budgetText: payload.budgetText.trim().slice(0, 30) }
          : {}),
        ...(roomGenderRule ? { roomGenderRule } : {}),
        ...(authorContact ? { authorContact } : {}),
        habitTags,
        safetyAgreed: true,
        ...(tripId ? { tripId } : {}),
        applicantOpenids: [],
        applications: [],
        status: 'open',
        authorSnapshot: buildAuthorSnapshotForMe(viewerIdentity),
        createdAt: now,
        updatedAt: now
      };

      RECRUITS.unshift(created);
      return delay(sanitizeRecruitForViewer(created, viewerIdentity, ME._openid));
    }

    case 'apply': {
      const recruitId = typeof p.recruitId === 'string' ? p.recruitId.trim() : '';
      const intro = typeof p.intro === 'string' ? p.intro.trim().slice(0, 60) : '';
      if (intro.length < 2) throw new Error('请填写 2-60 字自我介绍');
      const contact = sanitizeContact(p.contact);
      if (!contact) throw new Error('请填写有效的联系方式（微信/QQ/邮箱）');

      const post = RECRUITS.find((r) => r._id === recruitId);
      if (!post) throw new Error('招募信息不存在');
      if (post._openid === ME._openid) throw new Error('不能申请自己发布的招募');
      if (post.scope === 'campus' && viewerIdentity !== 'student') {
        throw new Error('仅支持学生身份申请校内招募');
      }

      const apps = getNormalizedApps(post);
      const mine = apps.find((item) => item.openid === ME._openid);
      if (mine && (mine.status === 'pending' || mine.status === 'approved')) {
        return delay({
          post: sanitizeRecruitForViewer(post, viewerIdentity, ME._openid),
          joinedTripId: mine.status === 'approved' ? post.tripId || null : null
        });
      }
      if (post.status !== 'open') {
        throw new Error('该招募已满员或已关闭');
      }

      const snap = buildAuthorSnapshotForMe(viewerIdentity);
      const ts = dayjs().toISOString();
      const nextApps = apps.filter((item) => item.openid !== ME._openid);
      nextApps.push({
        applicantId: makeMockApplicantId(recruitId, ME._openid),
        openid: ME._openid,
        status: 'pending',
        intro,
        contact,
        nickname: snap.nickname,
        avatarUrl: snap.avatarUrl,
        identity: snap.identity || 'public',
        schoolDisplay: snap.schoolDisplay,
        homeCity: snap.homeCity,
        gradeOrRole: snap.gradeOrRole,
        sleepStyle: snap.sleepStyle,
        mbti: snap.mbti,
        createdAt: ts
      });
      post.applications = nextApps;
      post.updatedAt = ts;

      pushMockReminder({
        targetOpenid: post._openid,
        type: 'recruit_apply',
        title: `「${snap.nickname}」申请加入「${post.title}」`,
        recruitId,
        recruitScope: post.scope,
        tripId: post.tripId
      });

      return delay({
        post: sanitizeRecruitForViewer(post, viewerIdentity, ME._openid),
        joinedTripId: null
      });
    }

    case 'review': {
      const recruitId = typeof p.recruitId === 'string' ? p.recruitId.trim() : '';
      const applicantId = typeof p.applicantId === 'string' ? p.applicantId.trim() : '';
      const decision = p.decision as 'approve' | 'reject' | 'remove';
      const post = RECRUITS.find((r) => r._id === recruitId);
      if (!post) throw new Error('招募信息不存在');
      if (post._openid !== ME._openid) throw new Error('仅发布者可审核申请');

      const apps = getNormalizedApps(post);
      const target = apps.find((item) => item.applicantId === applicantId);
      if (!target) throw new Error('未找到申请记录');

      if (decision === 'approve' && target.status !== 'approved') {
        const approvedCount = apps.filter((x) => x.status === 'approved').length;
        if (approvedCount >= post.needSpots) throw new Error('该招募已满员');
      }

      target.status = decision === 'approve' ? 'approved' : 'rejected';
      target.reviewedAt = dayjs().toISOString();
      post.applications = apps;
      post.applicantOpenids = apps.filter((x) => x.status === 'approved').map((x) => x.openid);
      post.joinedCount = post.applicantOpenids.length;
      if (post.status !== 'closed') {
        post.status = post.joinedCount >= post.needSpots ? 'full' : 'open';
      }
      post.updatedAt = target.reviewedAt;

      if (post.tripId) {
        const trip = TRIPS.find((t) => t._id === post.tripId && !t.deletedAt);
        if (trip) {
          if (decision === 'approve' && !trip.memberOpenids.includes(target.openid)) {
            trip.memberOpenids.push(target.openid);
            trip.memberCount = trip.memberOpenids.length;
            post.tripJoinedOpenids = post.tripJoinedOpenids || [];
            if (!post.tripJoinedOpenids.includes(target.openid)) {
              post.tripJoinedOpenids.push(target.openid);
            }
          } else if (
            decision === 'remove' &&
            post.tripJoinedOpenids?.includes(target.openid) &&
            trip.creatorOpenid !== target.openid
          ) {
            trip.memberOpenids = trip.memberOpenids.filter((o) => o !== target.openid);
            trip.memberCount = trip.memberOpenids.length;
            post.tripJoinedOpenids = post.tripJoinedOpenids.filter((o) => o !== target.openid);
          }
        }
      }

      pushMockReminder({
        targetOpenid: target.openid,
        type: decision === 'approve' ? 'recruit_approved' : 'recruit_rejected',
        title:
          decision === 'approve'
            ? `上车申请已通过：「${post.title}」`
            : `本次未能同行：「${post.title}」`,
        recruitId,
        recruitScope: post.scope,
        tripId: post.tripId
      });

      return delay(sanitizeRecruitForViewer(post, viewerIdentity, ME._openid));
    }

    case 'cancelApply': {
      const recruitId = typeof p.recruitId === 'string' ? p.recruitId.trim() : '';
      const post = RECRUITS.find((r) => r._id === recruitId);
      if (!post) throw new Error('招募信息不存在');

      const apps = getNormalizedApps(post);
      post.applications = apps.filter((item) => item.openid !== ME._openid);
      post.applicantOpenids = post.applications
        .filter((item) => item.status === 'approved')
        .map((item) => item.openid);
      post.joinedCount = post.applicantOpenids.length;
      if (post.status === 'full' && post.joinedCount < post.needSpots) {
        post.status = 'open';
      }
      post.updatedAt = dayjs().toISOString();

      const joinedViaRecruit = Array.isArray(post.tripJoinedOpenids) && post.tripJoinedOpenids.includes(ME._openid);
      if (joinedViaRecruit) {
        post.tripJoinedOpenids = post.tripJoinedOpenids!.filter((o) => o !== ME._openid);
        if (post.tripId) {
          const trip = TRIPS.find((t) => t._id === post.tripId && !t.deletedAt);
          if (trip && trip.creatorOpenid !== ME._openid && trip.memberOpenids.includes(ME._openid)) {
            trip.memberOpenids = trip.memberOpenids.filter((o) => o !== ME._openid);
            trip.memberCount = trip.memberOpenids.length;
            trip.memberAvatars = trip.memberOpenids
              .map((o) => USERS.find((u) => u._openid === o)?.avatarUrl || (o === ME._openid ? ME.avatarUrl : ''))
              .filter(Boolean);
            trip.updatedAt = dayjs().toISOString();
          }
        }
      }

      return delay(sanitizeRecruitForViewer(post, viewerIdentity, ME._openid));
    }

    case 'close': {
      const recruitId = typeof p.recruitId === 'string' ? p.recruitId.trim() : '';
      const post = RECRUITS.find((r) => r._id === recruitId);
      if (!post) throw new Error('招募信息不存在');
      if (post._openid !== ME._openid) throw new Error('仅发布者可关闭招募');

      post.status = 'closed';
      post.updatedAt = dayjs().toISOString();
      return delay(sanitizeRecruitForViewer(post, viewerIdentity, ME._openid));
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
