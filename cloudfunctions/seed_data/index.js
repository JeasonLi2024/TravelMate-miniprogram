// ============================================
// seed_data：一次性数据种子云函数
// 作用：
//   1. 清除"云链路冒烟测试"行程与无 _openid 的孤儿用户
//   2. 幂等清理旧演示数据
//   3. 导入与 H5 mock（src/data/_db.ts）一致的演示数据
//   4. 把当前调用者加入所有演示行程成员（否则查不到）
// 可重复调用（幂等）；上线后可整体删除本函数
// ============================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const NOW = Date.now();
const DAY = 86400000;
const d = (offsetDays, hour = 12) => {
  const t = new Date(NOW + offsetDays * DAY);
  t.setHours(hour, 0, 0, 0);
  return t.toISOString();
};
const dateStr = (offsetDays) =>
  new Date(NOW + offsetDays * DAY).toISOString().slice(0, 10);
const isoOffset = (offsetHours) => new Date(NOW + offsetHours * 3600000).toISOString();
const pic = (id, w, h) => `https://picsum.photos/id/${id}/${w}/${h}`;
const avatar = (id) => pic(id, 200, 200);

// ---------- 用户 ----------
const trustOf = (sum, count) => ({
  completedTrips: 3,
  lastTripAt: d(-25),
  ratings: { sum, count }
});

const USERS = [
  {
    _id: 'u_me',
    _openid: 'mock_me',
    nickname: '旅行家小鹿',
    avatarUrl: avatar(64),
    interestTags: ['美食寻味', '人文古迹', '城市漫游'],
    createdAt: d(-300),
    trustProfile: trustOf(28, 6),
    identity: 'student',
    onboardingDone: true,
    socialProfile: {
      university: '南京大学',
      homeCity: '南京',
      gradeOrRole: '大三 · 本科',
      sleepStyle: 'balanced',
      mbti: 'ENFP'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'moderate',
      budgetLevel: '学生穷游',
      travelStyle: 'car_free',
      companion: 'roommates',
      campusCity: '南京',
      hasStudentId: true,
      dormCurfew: '23:00',
      dietary: [],
      avoid: [],
      updatedAt: d(-5)
    }
  },
  {
    _id: 'u_2',
    _openid: 'mock_u2',
    nickname: '阿澈',
    avatarUrl: avatar(91),
    interestTags: ['自然风光', '徒步登山', '露营星空'],
    createdAt: d(-280),
    trustProfile: trustOf(28, 6),
    identity: 'student',
    onboardingDone: true,
    socialProfile: {
      university: '南京大学',
      homeCity: '南京',
      gradeOrRole: '大三 · 本科',
      sleepStyle: 'balanced',
      mbti: 'ENFP'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'moderate',
      budgetLevel: '学生穷游',
      travelStyle: 'car_free',
      companion: 'friends',
      campusCity: '南京',
      hasStudentId: true,
      dormCurfew: '23:00',
      dietary: [],
      avoid: [],
      updatedAt: d(-10)
    }
  },
  {
    _id: 'u_3',
    _openid: 'mock_u3',
    nickname: '泡泡',
    avatarUrl: avatar(177),
    interestTags: ['美食寻味', '摄影出片', '小众秘境'],
    createdAt: d(-260),
    trustProfile: trustOf(12, 3),
    identity: 'student',
    onboardingDone: true,
    socialProfile: {
      university: '南京师范大学',
      homeCity: '南京',
      gradeOrRole: '大四 · 本科',
      sleepStyle: 'late',
      mbti: 'ISFP'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'relaxed',
      budgetLevel: '学生穷游',
      travelStyle: 'car_free',
      companion: 'friends',
      campusCity: '南京',
      hasStudentId: true,
      dormCurfew: 'none',
      dietary: [],
      avoid: [],
      updatedAt: d(-12)
    }
  },
  {
    _id: 'u_4',
    _openid: 'mock_u4',
    nickname: '老白',
    avatarUrl: avatar(338),
    interestTags: ['人文古迹', '博物馆控', '夜市烟火气'],
    createdAt: d(-240),
    trustProfile: trustOf(0, 0),
    identity: 'public',
    onboardingDone: true,
    socialProfile: {
      homeCity: '厦门',
      gradeOrRole: '自由摄影师',
      sleepStyle: 'late',
      mbti: 'INTP'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'relaxed',
      budgetLevel: '经济穷游',
      travelStyle: 'car_free',
      companion: 'friends',
      campusCity: '厦门',
      hasStudentId: false,
      dietary: [],
      avoid: [],
      updatedAt: d(-14)
    }
  },
  {
    _id: 'u_5',
    _openid: 'mock_u5',
    nickname: '桃子',
    avatarUrl: avatar(1027),
    interestTags: ['海岛度假', '温泉疗愈', '亲子同游'],
    createdAt: d(-220),
    trustProfile: trustOf(0, 0),
    identity: 'student',
    onboardingDone: true,
    socialProfile: {
      university: '四川大学',
      homeCity: '成都',
      gradeOrRole: '研一 · 硕士',
      sleepStyle: 'early',
      mbti: 'INFJ'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'relaxed',
      budgetLevel: '经济穷游',
      travelStyle: 'car_free',
      companion: 'friends',
      campusCity: '成都',
      hasStudentId: true,
      dormCurfew: '23:00',
      dietary: [],
      avoid: [],
      updatedAt: d(-16)
    }
  },
  {
    _id: 'u_6',
    _openid: 'mock_u6',
    nickname: '林野',
    avatarUrl: avatar(1005),
    interestTags: ['自然风光', '徒步登山', '摄影出片'],
    createdAt: d(-200),
    trustProfile: trustOf(29, 6),
    identity: 'public',
    onboardingDone: true,
    socialProfile: {
      homeCity: '成都',
      gradeOrRole: '户外领队',
      sleepStyle: 'early',
      mbti: 'ENTJ'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'intense',
      budgetLevel: '舒适出行',
      travelStyle: 'self_drive',
      companion: 'friends',
      campusCity: '成都',
      hasStudentId: false,
      dietary: [],
      avoid: [],
      updatedAt: d(-18)
    }
  },
  {
    _id: 'u_7',
    _openid: 'mock_u7',
    nickname: '知夏',
    avatarUrl: avatar(1011),
    interestTags: ['海岛度假', '美食寻味', '城市漫游'],
    createdAt: d(-180),
    trustProfile: trustOf(14, 3),
    identity: 'public',
    onboardingDone: true,
    socialProfile: {
      homeCity: '青岛',
      gradeOrRole: '品牌设计师',
      sleepStyle: 'balanced',
      mbti: 'INFP'
    },
    privacy: {
      hideSchoolFull: false,
      teammatesOnly: false
    },
    travelProfile: {
      pace: 'relaxed',
      budgetLevel: '舒适出行',
      travelStyle: 'car_free',
      companion: 'friends',
      campusCity: '青岛',
      hasStudentId: false,
      dietary: [],
      avoid: [],
      updatedAt: d(-20)
    }
  }
];
const openidOf = (openid) => USERS.find((u) => u._openid === openid);

// ---------- 行程（校园 DLC 3 行程置顶） ----------
const TRIPS = [
  {
    _id: 't_weekend_nj',
    title: '周末周边游 · 南京2日',
    creatorOpenid: 'mock_me',
    creatorNickname: '旅行家小鹿',
    memberOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'],
    memberCount: 4,
    memberAvatars: [avatar(64), avatar(91), avatar(177), avatar(338)],
    startDate: dateStr(4),
    endDate: dateStr(5),
    destination: { city: '南京', name: '先锋书店与老门东', lat: 32.049, lng: 118.774 },
    status: 'voting',
    travelStyle: 'car_free',
    sourceType: 'template',
    sourceRefId: 'weekend',
    createdAt: d(-3),
    updatedAt: d(0, 14)
  },
  {
    _id: 't_club_djy',
    title: '社团团建 · 青城山2日',
    creatorOpenid: 'mock_u3',
    creatorNickname: '泡泡',
    memberOpenids: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'],
    memberCount: 4,
    memberAvatars: [avatar(64), avatar(177), avatar(338), avatar(1027)],
    startDate: dateStr(-1),
    endDate: dateStr(0),
    destination: { city: '都江堰', name: '青城山', lat: 30.902, lng: 103.567 },
    status: 'ongoing',
    travelStyle: 'car_free',
    sourceType: 'template',
    sourceRefId: 'club',
    createdAt: d(-5),
    updatedAt: d(0, 13)
  },
  {
    _id: 't_grad_cd',
    title: '毕业旅行 · 成都5日行',
    creatorOpenid: 'mock_me',
    creatorNickname: '旅行家小鹿',
    memberOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'],
    memberCount: 4,
    memberAvatars: [avatar(64), avatar(91), avatar(177), avatar(338)],
    startDate: '2026-06-22',
    endDate: '2026-06-26',
    destination: { city: '成都', name: '宽窄巷子', lat: 30.6696, lng: 104.0556 },
    status: 'finished',
    travelStyle: 'car_free',
    sourceType: 'template',
    sourceRefId: 'graduation',
    createdAt: d(-190),
    updatedAt: d(0, 12)
  },
  {
    _id: 't_dali',
    title: '洱海环线慢游记',
    creatorOpenid: 'mock_me',
    creatorNickname: '旅行家小鹿',
    memberOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'],
    memberCount: 5,
    memberAvatars: [avatar(64), avatar(91), avatar(177), avatar(338), avatar(1027)],
    startDate: dateStr(-24),
    endDate: dateStr(-21),
    destination: { city: '大理', name: '大理古城', lat: 25.693, lng: 100.16 },
    status: 'finished',
    sourceType: 'recommendation',
    createdAt: d(-40),
    updatedAt: d(-25)
  },
  {
    _id: 't_kangding',
    title: '川西雪线 · 温泉疗愈',
    creatorOpenid: 'mock_u2',
    creatorNickname: '阿澈',
    memberOpenids: ['mock_me', 'mock_u2', 'mock_u3'],
    memberCount: 3,
    memberAvatars: [avatar(64), avatar(91), avatar(177)],
    startDate: dateStr(-2),
    endDate: dateStr(2),
    destination: { city: '康定', name: '海螺沟', lat: 29.63, lng: 102.01 },
    status: 'ongoing',
    sourceType: 'blindbox',
    createdAt: d(-20),
    updatedAt: d(-1)
  },
  {
    _id: 't_xiamen',
    title: '厦门环岛路 · 落日计划',
    creatorOpenid: 'mock_me',
    creatorNickname: '旅行家小鹿',
    memberOpenids: ['mock_me', 'mock_u4'],
    memberCount: 2,
    memberAvatars: [avatar(64), avatar(338)],
    startDate: dateStr(2),
    endDate: dateStr(5),
    destination: { city: '厦门', name: '环岛路', lat: 24.44, lng: 118.11 },
    status: 'voting',
    sourceType: 'manual',
    createdAt: d(-6),
    updatedAt: d(-1)
  },
  {
    _id: 't_chongqing',
    title: '重庆火锅江湖 · 3日暴走',
    creatorOpenid: 'mock_u2',
    creatorNickname: '阿澈',
    memberOpenids: ['mock_me', 'mock_u2'],
    memberCount: 2,
    memberAvatars: [avatar(64), avatar(91)],
    startDate: '2027-01-01',
    endDate: '2027-01-03',
    destination: { city: '重庆', name: '解放碑', lat: 29.56, lng: 106.55 },
    status: 'planning',
    sourceType: 'manual',
    createdAt: d(-3),
    updatedAt: d(-3)
  },
  {
    _id: 't_mohe',
    title: '漠河极光追光之旅',
    creatorOpenid: 'mock_me',
    creatorNickname: '旅行家小鹿',
    memberOpenids: ['mock_me', 'mock_u3', 'mock_u5'],
    memberCount: 3,
    memberAvatars: [avatar(64), avatar(177), avatar(1027)],
    startDate: '2026-12-28',
    endDate: '2026-12-30',
    destination: { city: '漠河', name: '北极村', lat: 53.48, lng: 122.35 },
    status: 'planning',
    sourceType: 'blindbox',
    createdAt: d(-2),
    updatedAt: d(-2)
  },
  {
    _id: 't_qinghai',
    title: '青海湖骑行少年',
    creatorOpenid: 'mock_u4',
    creatorNickname: '老白',
    memberOpenids: ['mock_me', 'mock_u4', 'mock_u5'],
    memberCount: 3,
    memberAvatars: [avatar(64), avatar(338), avatar(1027)],
    startDate: '2026-08-10',
    endDate: '2026-08-13',
    destination: { city: '西宁', name: '青海湖', lat: 36.88, lng: 100.21 },
    status: 'finished',
    sourceType: 'manual',
    createdAt: d(-102),
    updatedAt: d(-95)
  }
];

// ---------- 行程项 ----------
const item = (id, tripId, dayIndex, timeSlot, seq, poiName, poiType, estMinutes, opts = {}) => ({
  _id: id,
  tripId,
  dayIndex,
  timeSlot,
  seq,
  poiName,
  poiType,
  lat: opts.lat,
  lng: opts.lng,
  estMinutes,
  note: opts.note,
  checkedInOpenids: opts.checked || [],
  checkedInAvatars: (opts.checked || []).map((o) => (openidOf(o) || {}).avatarUrl).filter(Boolean)
});

const ITINERARIES = [
  // ---- 周末周边 · 南京（校园模板，投票筹备中） ----
  item('it_nj1_1', 't_weekend_nj', 1, 'morning', 1, '先锋书店五台山店', 'sight', 90, { lat: 32.0493, lng: 118.7737, note: '防空洞书店打卡挑明信片' }),
  item('it_nj1_2', 't_weekend_nj', 1, 'afternoon', 1, '南京博物院', 'sight', 180, { lat: 32.0414, lng: 118.8252, note: '需提前官方免费预约，带学生证' }),
  item('it_nj1_3', 't_weekend_nj', 1, 'evening', 1, '科巷小吃街', 'food', 110, { lat: 32.0398, lng: 118.7958, note: '平价碳水巡礼：烤鸭、藕饼、糖芋苗' }),
  item('it_nj2_1', 't_weekend_nj', 2, 'morning', 1, '玄武湖公园', 'sight', 150, { lat: 32.0717, lng: 118.7966, note: '免费入园，沿城墙环湖散步' }),
  item('it_nj2_2', 't_weekend_nj', 2, 'afternoon', 1, '老门东历史街区', 'sight', 150, { lat: 32.0124, lng: 118.7897, note: '青砖老街与小众手账文创' }),
  item('it_nj2_3', 't_weekend_nj', 2, 'evening', 1, '南京南站返程', 'transport', 60, { lat: 31.9708, lng: 118.7977, note: '预留地铁返校时间' }),
  // ---- 大理（已结束） ----
  item('it_d1_1', 't_dali', 1, 'morning', 1, '大理古城', 'sight', 180, { lat: 25.693, lng: 100.16, note: '五华楼看全景', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d1_2', 't_dali', 1, 'morning', 2, '再回首凉鸡米线', 'food', 60, { lat: 25.692, lng: 100.161, checked: ['mock_me', 'mock_u3', 'mock_u4'] }),
  item('it_d1_3', 't_dali', 1, 'afternoon', 1, '崇圣寺三塔', 'sight', 150, { lat: 25.72, lng: 100.14, checked: ['mock_me', 'mock_u2', 'mock_u5'] }),
  item('it_d1_4', 't_dali', 1, 'evening', 1, '人民路夜市', 'food', 120, { lat: 25.694, lng: 100.158, note: '烤乳扇必吃', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d2_1', 't_dali', 2, 'morning', 1, '喜洲古镇', 'sight', 210, { lat: 25.856, lng: 100.128, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d2_2', 't_dali', 2, 'morning', 2, '喜洲破酥粑粑', 'food', 40, { lat: 25.855, lng: 100.129, checked: ['mock_me', 'mock_u2'] }),
  item('it_d2_3', 't_dali', 2, 'afternoon', 1, '海舌生态公园', 'sight', 120, { lat: 25.79, lng: 100.14, checked: ['mock_me', 'mock_u3', 'mock_u5'] }),
  item('it_d2_4', 't_dali', 2, 'evening', 1, '双廊海景晚餐', 'food', 90, { lat: 25.958, lng: 100.185, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d3_1', 't_dali', 3, 'morning', 1, '环海西路骑行', 'transport', 240, { lat: 25.72, lng: 100.15, note: '电动车环海', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d3_2', 't_dali', 3, 'afternoon', 1, '小普陀', 'sight', 60, { lat: 25.9, lng: 100.2, checked: ['mock_me', 'mock_u2', 'mock_u5'] }),
  item('it_d3_3', 't_dali', 3, 'evening', 1, '才村码头日落', 'sight', 90, { lat: 25.7, lng: 100.16, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_d4_1', 't_dali', 4, 'morning', 1, '寂照庵', 'sight', 120, { lat: 25.68, lng: 100.14, note: '斋饭值得排队', checked: ['mock_me', 'mock_u3', 'mock_u4'] }),
  item('it_d4_2', 't_dali', 4, 'afternoon', 1, '返程大理站', 'transport', 60, { checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  // ---- 康定（进行中） ----
  item('it_k1_1', 't_kangding', 1, 'morning', 1, '木格措景区', 'sight', 210, { lat: 30.13, lng: 101.9, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k1_2', 't_kangding', 1, 'morning', 2, '磨西老街藏面', 'food', 50, { lat: 29.632, lng: 102.011, checked: ['mock_me', 'mock_u2'] }),
  item('it_k1_3', 't_kangding', 1, 'afternoon', 1, '海螺沟冰川森林公园', 'sight', 240, { lat: 29.6, lng: 102.02, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k1_4', 't_kangding', 1, 'evening', 1, '磨西古镇夜逛', 'sight', 90, { lat: 29.633, lng: 102.01, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k2_1', 't_kangding', 2, 'morning', 1, '红石滩', 'sight', 120, { lat: 29.58, lng: 102.05, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k2_2', 't_kangding', 2, 'afternoon', 1, '二号营地温泉', 'hotel', 180, { lat: 29.61, lng: 102.03, note: '雪山下的温泉', checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k2_3', 't_kangding', 2, 'evening', 1, '藏式火锅', 'food', 100, { lat: 29.631, lng: 102.012, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_k3_1', 't_kangding', 3, 'morning', 1, '折多山观景台', 'sight', 90, { lat: 30.02, lng: 101.88, note: '垭口风大注意保暖', checked: ['mock_me'] }),
  item('it_k3_2', 't_kangding', 3, 'afternoon', 1, '康定情歌广场', 'sight', 120, { lat: 30.05, lng: 101.96 }),
  item('it_k3_3', 't_kangding', 3, 'evening', 1, '康定夜市', 'food', 90, { lat: 30.051, lng: 101.962 }),
  item('it_k4_1', 't_kangding', 4, 'morning', 1, '新都桥摄影天堂', 'sight', 180, { lat: 30.05, lng: 101.5 }),
  item('it_k4_2', 't_kangding', 4, 'afternoon', 1, '塔公草原', 'sight', 150, { lat: 30.42, lng: 101.51 }),
  item('it_k4_3', 't_kangding', 4, 'evening', 1, '牧民家访 · 酥油茶', 'food', 90, {}),
  item('it_k5_1', 't_kangding', 5, 'morning', 1, '返程甘孜格萨尔机场', 'transport', 120, {}),
  // ---- 厦门（投票中） ----
  item('it_x1_1', 't_xiamen', 1, 'evening', 1, '中山路步行街', 'food', 120, {}),
  // ---- 青海湖（已结束） ----
  item('it_q1_1', 't_qinghai', 1, 'morning', 1, '塔尔寺', 'sight', 180, { lat: 36.48, lng: 101.57, checked: ['mock_me', 'mock_u4', 'mock_u5'] }),
  item('it_q1_2', 't_qinghai', 1, 'afternoon', 1, '日月山', 'sight', 90, { lat: 36.24, lng: 101.12, checked: ['mock_me', 'mock_u4'] }),
  item('it_q2_1', 't_qinghai', 2, 'morning', 1, '二郎剑景区', 'sight', 180, { lat: 36.58, lng: 100.24, checked: ['mock_me', 'mock_u4', 'mock_u5'] }),
  item('it_q2_2', 't_qinghai', 2, 'afternoon', 1, '湖畔骑行', 'transport', 200, { lat: 36.62, lng: 100.19, checked: ['mock_me', 'mock_u4', 'mock_u5'] }),
  item('it_q3_1', 't_qinghai', 3, 'morning', 1, '茶卡盐湖', 'sight', 240, { lat: 36.77, lng: 99.1, checked: ['mock_me', 'mock_u4', 'mock_u5'] }),
  item('it_q4_1', 't_qinghai', 4, 'morning', 1, '返程西宁 · 莫家街', 'food', 120, { lat: 36.62, lng: 101.78, checked: ['mock_me', 'mock_u4', 'mock_u5'] }),
  // ---- 毕业旅行 · 成都（校园模板，已结束） ----
  item('it_g1_1', 't_grad_cd', 1, 'morning', 1, '宽窄巷子', 'sight', 150, { lat: 30.6696, lng: 104.0556, note: '学士服合影首站', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g1_2', 't_grad_cd', 1, 'afternoon', 1, '人民公园鹤鸣茶社', 'food', 90, { lat: 30.6574, lng: 104.0555, checked: ['mock_me', 'mock_u2', 'mock_u3'] }),
  item('it_g1_3', 't_grad_cd', 1, 'evening', 1, '玉林路小酒馆', 'food', 120, { lat: 30.63, lng: 104.06, note: '最后一晚的 live', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g2_1', 't_grad_cd', 2, 'morning', 1, '大熊猫繁育研究基地', 'sight', 210, { lat: 30.735, lng: 104.145, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g2_2', 't_grad_cd', 2, 'afternoon', 1, '建设路小吃街', 'food', 90, { lat: 30.672, lng: 104.109, checked: ['mock_me', 'mock_u2', 'mock_u4'] }),
  item('it_g3_1', 't_grad_cd', 3, 'morning', 1, '都江堰景区', 'sight', 240, { lat: 31.002, lng: 103.618, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g3_2', 't_grad_cd', 3, 'evening', 1, '南桥夜景', 'sight', 60, { lat: 31.0, lng: 103.616, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g4_1', 't_grad_cd', 4, 'morning', 1, '青城山前山', 'sight', 240, { lat: 30.902, lng: 103.568, checked: ['mock_me', 'mock_u3'] }),
  item('it_g4_2', 't_grad_cd', 4, 'afternoon', 1, '街子古镇', 'sight', 120, { lat: 30.728, lng: 103.556, checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g5_1', 't_grad_cd', 5, 'morning', 1, '四川大学望江校区', 'sight', 90, { lat: 30.63, lng: 104.083, note: '毕业照补拍', checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  item('it_g5_2', 't_grad_cd', 5, 'afternoon', 1, '返程成都东站', 'transport', 60, { checked: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'] }),
  // ---- 社团团建 · 青城山（校园模板，已结束） ----
  item('it_c1_1', 't_club_djy', 1, 'morning', 1, '青城山山门集合', 'sight', 30, { lat: 30.9, lng: 103.57, note: '清点人数领物资', checked: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_c1_2', 't_club_djy', 1, 'morning', 2, '青城山前山徒步', 'sight', 180, { lat: 30.902, lng: 103.568, checked: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_c1_3', 't_club_djy', 1, 'afternoon', 1, '团队拓展草坪', 'sight', 120, { lat: 30.899, lng: 103.571, note: '破冰游戏与协作挑战', checked: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_c1_4', 't_club_djy', 1, 'evening', 1, '青城山老腊肉农家菜', 'food', 120, { lat: 30.898, lng: 103.573, checked: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'] }),
  item('it_c2_1', 't_club_djy', 2, 'morning', 1, '都江堰景区', 'sight', 180, { lat: 31.002, lng: 103.618, note: '凭学生证半价入园', checked: ['mock_u3', 'mock_u4'] }),
  item('it_c2_2', 't_club_djy', 2, 'afternoon', 1, '南桥 · 返程', 'transport', 90, { lat: 31.0, lng: 103.616 })
];

// ---------- 投票 ----------
const VOTES = [
  {
    _id: 'v_nj_date',
    tripId: 't_weekend_nj',
    kind: 'date',
    title: '凑个都有空的周末去南京',
    options: [
      { id: 'opt_nj_1', label: `${dateStr(4).slice(5).replace('-', '.')} - ${dateStr(5).slice(5).replace('-', '.')}（本周末）`, dateStart: dateStr(4), dateEnd: dateStr(5), intentScore: 6, voteCount: 3 },
      { id: 'opt_nj_2', label: `${dateStr(11).slice(5).replace('-', '.')} - ${dateStr(12).slice(5).replace('-', '.')}（下周末）`, dateStart: dateStr(11), dateEnd: dateStr(12), intentScore: 2, voteCount: 2 },
      { id: 'opt_nj_3', label: `${dateStr(18).slice(5).replace('-', '.')} - ${dateStr(19).slice(5).replace('-', '.')}（下旬）`, dateStart: dateStr(18), dateEnd: dateStr(19), intentScore: 0, voteCount: 1 }
    ],
    maxVotesPerUser: 2,
    deadline: d(2),
    status: 'open',
    createdBy: 'mock_me',
    createdAt: d(-2),
    myOptionIds: ['opt_nj_1', 'opt_nj_2'],
    creatorNickname: '旅行家小鹿'
  },
  {
    _id: 'v_dali1',
    tripId: 't_dali',
    title: 'Day2 上午去哪儿',
    options: [
      { id: 'opt_d1', label: '喜洲古镇', poiName: '喜洲古镇', voteCount: 4 },
      { id: 'opt_d2', label: '苍山索道', poiName: '苍山', voteCount: 1 }
    ],
    maxVotesPerUser: 1,
    deadline: d(-38, 20),
    status: 'closed',
    resultOptionId: 'opt_d1',
    createdBy: 'mock_me',
    createdAt: d(-39),
    myOptionIds: ['opt_d1'],
    creatorNickname: '旅行家小鹿'
  },
  {
    _id: 'v_xiamen1',
    tripId: 't_xiamen',
    title: '首晚住宿选哪儿',
    options: [
      { id: 'opt_x1', label: '曾厝垵海景民宿', poiName: '曾厝垵', lat: 24.434, lng: 118.105, voteCount: 2 },
      { id: 'opt_x2', label: '环岛路海景酒店', poiName: '环岛路', lat: 24.44, lng: 118.11, voteCount: 1 },
      { id: 'opt_x3', label: '中山路老城客栈', poiName: '中山路', lat: 24.455, lng: 118.08, voteCount: 1 }
    ],
    maxVotesPerUser: 2,
    deadline: d(2),
    status: 'open',
    createdBy: 'mock_me',
    createdAt: d(-1),
    myOptionIds: ['opt_x1', 'opt_x2'],
    creatorNickname: '旅行家小鹿'
  }
];

const VOTE_RECORDS = [
  { _id: 'vr_nj1', voteId: 'v_nj_date', optionId: 'opt_nj_1', _openid: 'mock_me', createdAt: d(-2), intent: 2 },
  { _id: 'vr_nj2', voteId: 'v_nj_date', optionId: 'opt_nj_2', _openid: 'mock_me', createdAt: d(-2), intent: 1 },
  { _id: 'vr_nj3', voteId: 'v_nj_date', optionId: 'opt_nj_1', _openid: 'mock_u2', createdAt: d(-1), intent: 2 },
  { _id: 'vr_nj4', voteId: 'v_nj_date', optionId: 'opt_nj_3', _openid: 'mock_u2', createdAt: d(-1), intent: -1 },
  { _id: 'vr_nj5', voteId: 'v_nj_date', optionId: 'opt_nj_1', _openid: 'mock_u3', createdAt: d(-1), intent: 2 },
  { _id: 'vr_nj6', voteId: 'v_nj_date', optionId: 'opt_nj_2', _openid: 'mock_u4', createdAt: d(0), intent: 1 },
  { _id: 'vr_nj7', voteId: 'v_nj_date', optionId: 'opt_nj_3', _openid: 'mock_u4', createdAt: d(0), intent: 1 },
  { _id: 'vr1', voteId: 'v_dali1', optionId: 'opt_d1', _openid: 'mock_me', createdAt: d(-39) },
  { _id: 'vr2', voteId: 'v_dali1', optionId: 'opt_d1', _openid: 'mock_u2', createdAt: d(-39) },
  { _id: 'vr3', voteId: 'v_dali1', optionId: 'opt_d1', _openid: 'mock_u3', createdAt: d(-38) },
  { _id: 'vr4', voteId: 'v_dali1', optionId: 'opt_d1', _openid: 'mock_u4', createdAt: d(-38) },
  { _id: 'vr5', voteId: 'v_dali1', optionId: 'opt_d2', _openid: 'mock_u5', createdAt: d(-38) },
  { _id: 'vr6', voteId: 'v_xiamen1', optionId: 'opt_x1', _openid: 'mock_u4', createdAt: d(-1) },
  { _id: 'vr7', voteId: 'v_xiamen1', optionId: 'opt_x1', _openid: 'mock_me', createdAt: d(-1) },
  { _id: 'vr8', voteId: 'v_xiamen1', optionId: 'opt_x2', _openid: 'mock_me', createdAt: d(-1) },
  { _id: 'vr9', voteId: 'v_xiamen1', optionId: 'opt_x3', _openid: 'mock_u4', createdAt: d(-1) }
];

// ---------- 打卡 ----------
const checkin = (id, tripId, _openid, itineraryId, poiName, lat, lng, freeCheckin, photoIds, note, checkedAt) => ({
  _id: id,
  tripId,
  _openid,
  itineraryId,
  poiName,
  lat,
  lng,
  freeCheckin,
  photos: photoIds.map((_, i) => `cloud://mock/${tripId}/${id}/${i + 1}.jpg`),
  photoUrls: photoIds.map((pid) => pic(pid, 750, 500)),
  note,
  checkedAt,
  createdAt: checkedAt,
  nickname: (openidOf(_openid) || {}).nickname,
  avatarUrl: (openidOf(_openid) || {}).avatarUrl
});

const CHECKINS = [
  checkin('ck_d1', 't_dali', 'mock_me', 'it_d1_1', '大理古城', 25.693, 100.16, false, [1082, 787], '洋人街的阳光刚刚好', d(-24, 10)),
  checkin('ck_d2', 't_dali', 'mock_u2', 'it_d1_1', '大理古城', 25.693, 100.159, false, [1082], '城墙根下晒太阳', d(-24, 11)),
  checkin('ck_d3', 't_dali', 'mock_me', 'it_d1_2', '再回首凉鸡米线', 25.692, 100.161, false, [312], '米线必点，酸甜口绝了', d(-24, 12)),
  checkin('ck_d4', 't_dali', 'mock_me', 'it_d1_3', '崇圣寺三塔', 25.72, 100.14, false, [1036], '三塔倒影经典机位', d(-24, 15)),
  checkin('ck_d5', 't_dali', 'mock_u2', 'it_d2_1', '喜洲古镇', 25.856, 100.128, false, [787, 3], '稻田边喝咖啡', d(-23, 10)),
  checkin('ck_d6', 't_dali', 'mock_u3', 'it_d2_2', '喜洲破酥粑粑', 25.855, 100.129, false, [401], '排队半小时，值得', d(-23, 11)),
  checkin('ck_d7', 't_dali', 'mock_me', 'it_d3_1', '环海西路', 25.72, 100.15, false, [1015, 1018, 1044], '一路都是风和湖', d(-22, 14)),
  checkin('ck_d8', 't_dali', 'mock_u4', 'it_d3_3', '才村码头', 25.7, 100.16, false, [1018], '日落时分的洱海', d(-22, 19)),
  checkin('ck_d9', 't_dali', 'mock_me', undefined, '双廊某家无名咖啡馆', 25.958, 100.186, true, [1039], '自由打卡：路过随手拍', d(-22, 16)),
  checkin('ck_k1', 't_kangding', 'mock_me', 'it_k1_1', '木格措景区', 30.13, 101.9, false, [1015, 1036], '高山湖水蓝得不像话', d(-2, 10)),
  checkin('ck_k2', 't_kangding', 'mock_u2', 'it_k1_1', '木格措景区', 30.131, 101.901, false, [1015], '七色海打卡', d(-2, 10)),
  checkin('ck_k3', 't_kangding', 'mock_u3', 'it_k1_3', '海螺沟冰川森林公园', 29.6, 102.02, false, [1039, 1044], '冰川就在眼前！', d(-2, 15)),
  checkin('ck_k4', 't_kangding', 'mock_me', 'it_k2_2', '二号营地温泉', 29.61, 102.03, false, [1080], '雪山温泉yyds', d(-1, 16)),
  checkin('ck_k5', 't_kangding', 'mock_u2', 'it_k2_2', '二号营地温泉', 29.611, 102.031, false, [1080, 570], '泡完皮肤滑滑的', d(-1, 17)),
  checkin('ck_k6', 't_kangding', 'mock_me', 'it_k3_1', '折多山观景台', 30.02, 101.88, false, [1044], '垭口经幡与云海', d(0, 9)),
  // ---- 毕业旅行 · 成都（校园模板） ----
  checkin('ck_g1', 't_grad_cd', 'mock_me', 'it_g1_1', '宽窄巷子', 30.6696, 104.0556, false, [1082, 787], '学士服合影开拍', d(-174, 10)),
  checkin('ck_g2', 't_grad_cd', 'mock_u2', 'it_g1_3', '玉林路小酒馆', 30.63, 104.06, false, [1080], '最后一晚的 live 好上头', d(-174, 20)),
  checkin('ck_g3', 't_grad_cd', 'mock_u2', 'it_g2_1', '大熊猫繁育研究基地', 30.735, 104.145, false, [1015], '早八冲熊猫，值了', d(-173, 9)),
  checkin('ck_g4', 't_grad_cd', 'mock_u3', 'it_g3_1', '都江堰景区', 31.002, 103.618, false, [1036, 1044], '鱼嘴分水好壮观', d(-172, 10)),
  checkin('ck_g5', 't_grad_cd', 'mock_me', 'it_g4_1', '青城山前山', 30.902, 103.568, false, [1015, 1039], '前山爬完腿在抖', d(-171, 9)),
  checkin('ck_g6', 't_grad_cd', 'mock_u4', 'it_g5_1', '四川大学望江校区', 30.63, 104.083, false, [1082], '毕业照补拍完成', d(-170, 10)),
  // ---- 社团团建 · 青城山（校园模板，进行中） ----
  checkin('ck_c1', 't_club_djy', 'mock_me', 'it_c1_2', '青城山前山', 30.902, 103.568, false, [1015, 1018], '团建第一爬', d(-1, 10)),
  checkin('ck_c2', 't_club_djy', 'mock_u3', 'it_c1_3', '团队拓展草坪', 30.899, 103.571, false, [787], '破冰游戏笑到岔气', d(-1, 15)),
  checkin('ck_c3', 't_club_djy', 'mock_u5', 'it_c1_4', '青城山老腊肉农家菜', 30.898, 103.573, false, [312], '干饭现场，一扫而空', d(-1, 19)),
  checkin('ck_c4', 't_club_djy', 'mock_u4', 'it_c2_1', '都江堰景区', 31.002, 103.618, false, [1036], '学生票半价入园，全员合影打卡', d(0, 10)),
  checkin('ck_c5', 't_club_djy', 'mock_u3', 'it_c2_1', '都江堰景区', 31.003, 103.619, false, [1039], '安澜索桥晃起来了', d(0, 11))
];

// ---------- 故事 / 素材包 ----------
const STORIES = [
  {
    _id: 'st_dali',
    tripId: 't_dali',
    chapters: [
      { dayIndex: 1, date: dateStr(-24), title: '古城的第一缕风', content: '你在五华楼上看完整片灰瓦，风从洱海的方向吹上来。凉鸡米线的酸甜恰好压住了午后的燥意，晚上人民路的烟火气把一天的疲惫都收走了。', photoFileIds: ['cloud://mock/t_dali/ck_d1/1.jpg'], photoUrls: [pic(1082, 750, 500), pic(312, 750, 500)], locationNames: ['大理古城', '人民路夜市'] },
      { dayIndex: 2, date: dateStr(-23), title: '喜洲的稻田与粑粑', content: '你在稻田边喝完那杯咖啡，破酥粑粑的排队没有白等。海舌的水面向你展示了另一种蓝，晚上的海景餐桌上，所有人都在等同一轮落日。', photoFileIds: ['cloud://mock/t_dali/ck_d5/1.jpg'], photoUrls: [pic(787, 750, 500), pic(401, 750, 500)], locationNames: ['喜洲古镇', '海舌生态公园'] },
      { dayIndex: 3, date: dateStr(-22), title: '环海西路的风是自由形状', content: '电动车碾过一整段环海西路，你在小普陀停下看海鸥。才村码头的日落把湖面染成金色，你举起手机的时候，谁都没有说话。', photoFileIds: ['cloud://mock/t_dali/ck_d7/1.jpg'], photoUrls: [pic(1015, 750, 500), pic(1018, 750, 500)], locationNames: ['环海西路', '才村码头'] },
      { dayIndex: 4, date: dateStr(-21), title: '在寂照庵说再见', content: '最后一天你在寂照庵排队吃斋饭，多肉拼盆精致得像画。返程的高铁上，大家已经在计划下一次出发。', photoFileIds: ['cloud://mock/t_dali/ck_d6/1.jpg'], photoUrls: [pic(3, 750, 500)], locationNames: ['寂照庵'] }
    ],
    model: 'mock-model',
    createdAt: d(-24)
  },
  {
    _id: 'st_grad_cd',
    tripId: 't_grad_cd',
    chapters: [
      { dayIndex: 1, date: '2026-06-22', title: '把学士服穿给成都看', content: '上午在宽窄巷子拍下第一张学士服合影，下午在鹤鸣茶社被盖碗茶续了一下午的命。晚上玉林路的 live 一响，所有人都忘了明天还要早起。', photoFileIds: ['cloud://mock/t_grad_cd/ck_g1/1.jpg'], photoUrls: [pic(1082, 750, 500), pic(787, 750, 500)], locationNames: ['宽窄巷子', '玉林路'] },
      { dayIndex: 3, date: '2026-06-24', title: '都江堰的水声很轻', content: '鱼嘴把岷江分成两半，你在安澜索桥上晃着拍完了全班合照。南桥的夜灯亮起来时，有人说这趟毕业旅行值回票价。', photoFileIds: ['cloud://mock/t_grad_cd/ck_g4/1.jpg'], photoUrls: [pic(1036, 750, 500), pic(1044, 750, 500)], locationNames: ['都江堰景区', '南桥'] },
      { dayIndex: 5, date: '2026-06-26', title: '川大门口的最后一张合影', content: '回到望江校区补拍毕业照，图书馆前的台阶还是四年前的样子。返程的东站人很多，你们约好下次谁先结婚谁请客。', photoFileIds: ['cloud://mock/t_grad_cd/ck_g6/1.jpg'], photoUrls: [pic(1082, 750, 500)], locationNames: ['四川大学望江校区'] }
    ],
    model: 'mock-model',
    createdAt: d(-168)
  },
  {
    _id: 'st_club_djy',
    tripId: 't_club_djy',
    chapters: [
      { dayIndex: 1, date: dateStr(-33), title: '破冰从一顿老腊肉开始', content: '前山徒步时大家还客气，到了草坪上的破冰游戏就彻底放开。晚饭一桌老腊肉，新老成员的名字总算都对上了脸。', photoFileIds: ['cloud://mock/t_club_djy/ck_c2/1.jpg'], photoUrls: [pic(787, 750, 500), pic(312, 750, 500)], locationNames: ['青城山前山', '团队拓展草坪'] },
      { dayIndex: 2, date: dateStr(-32), title: '都江堰合影，团建收官', content: '第二天在都江堰景区拍下全员合影，南桥边分完最后一份特产。回程车上已经有人在问下次团建去哪儿。', photoFileIds: ['cloud://mock/t_club_djy/ck_c4/1.jpg'], photoUrls: [pic(1036, 750, 500)], locationNames: ['都江堰景区', '南桥'] }
    ],
    model: 'mock-model',
    createdAt: d(-31)
  }
];

const VIDEO_PACKS = [
  {
    _id: 'vp_dali',
    tripId: 't_dali',
    durationTemplate: '30s',
    storyboard: [
      { shotId: 's1', photoRef: 'cloud://mock/t_dali/ck_d1/1.jpg', photoUrl: pic(1082, 750, 500), durationSec: 2, caption: '出发，去有风的地方', transition: '定格开场', filter: '复古胶片' },
      { shotId: 's2', photoRef: 'cloud://mock/t_dali/ck_d1/2.jpg', photoUrl: pic(312, 750, 500), durationSec: 1.5, caption: '一碗米线开启旅程', transition: '叠化', filter: '暖阳' },
      { shotId: 's3', photoRef: 'cloud://mock/t_dali/ck_d4/1.jpg', photoUrl: pic(1036, 750, 500), durationSec: 2, caption: '三塔之下风马旗响', transition: '运镜', filter: '清透' },
      { shotId: 's4', photoRef: 'cloud://mock/t_dali/ck_d5/1.jpg', photoUrl: pic(787, 750, 500), durationSec: 1.5, caption: '喜洲的稻田在发呆', transition: '闪切', filter: '暖阳' },
      { shotId: 's5', photoRef: 'cloud://mock/t_dali/ck_d6/1.jpg', photoUrl: pic(401, 750, 500), durationSec: 1.5, caption: '排队的快乐是粑粑味', transition: '叠化', filter: '暖阳' },
      { shotId: 's6', photoRef: 'cloud://mock/t_dali/ck_d7/1.jpg', photoUrl: pic(1015, 750, 500), durationSec: 2, caption: '环海西路全是自由的风', transition: '运镜', filter: '清透' },
      { shotId: 's7', photoRef: 'cloud://mock/t_dali/ck_d8/1.jpg', photoUrl: pic(1018, 750, 500), durationSec: 2, caption: '把日落装进口袋', transition: '叠化', filter: '对比' },
      { shotId: 's8', photoRef: 'cloud://mock/t_dali/ck_d9/1.jpg', photoUrl: pic(1039, 750, 500), durationSec: 3, caption: '下一次出发，已经在路上', transition: '定格结尾', filter: '复古胶片' }
    ],
    bgm: {
      mood: '轻快治愈',
      bpm: '100-120',
      styleTags: ['木吉他民谣', '清新电子', 'Lo-Fi 慢摇'],
      tracks: ['轻快的木吉他扫弦', '带口哨的清新电子', 'Lo-Fi 慢节奏节拍']
    },
    script: {
      open: '如果生活有开关，那一定是洱海的风',
      ending: '旅程会结束，但风会记得我们'
    },
    createdAt: d(-23)
  },
  {
    _id: 'vp_grad_cd',
    tripId: 't_grad_cd',
    durationTemplate: '15s',
    storyboard: [
      { shotId: 's1', photoRef: 'cloud://mock/t_grad_cd/ck_g1/1.jpg', photoUrl: pic(1082, 750, 500), durationSec: 2, caption: '把学士服穿给成都看', transition: '定格开场', filter: '复古胶片' },
      { shotId: 's2', photoRef: 'cloud://mock/t_grad_cd/ck_g2/1.jpg', photoUrl: pic(1080, 750, 500), durationSec: 1.5, caption: '玉林路小酒馆的毕业夜', transition: '叠化', filter: '暖阳' },
      { shotId: 's3', photoRef: 'cloud://mock/t_grad_cd/ck_g3/1.jpg', photoUrl: pic(1015, 750, 500), durationSec: 2, caption: '早八冲熊猫基地', transition: '闪切', filter: '清透' },
      { shotId: 's4', photoRef: 'cloud://mock/t_grad_cd/ck_g4/1.jpg', photoUrl: pic(1036, 750, 500), durationSec: 2, caption: '都江堰的夏天和风', transition: '运镜', filter: '清透' },
      { shotId: 's5', photoRef: 'cloud://mock/t_grad_cd/ck_g6/1.jpg', photoUrl: pic(1082, 750, 500), durationSec: 3, caption: '下一站，各自闪闪发光', transition: '定格结尾', filter: '复古胶片' }
    ],
    bgm: {
      mood: '青春怀旧',
      bpm: '96-112',
      styleTags: ['校园民谣', '木吉他', '温柔鼓点'],
      tracks: ['凤凰花开的路口（吉他版）', '盛夏光年（轻快改编）', '再见十八岁 Lo-Fi']
    },
    script: {
      open: '最后一次以学生的名义，一起出发',
      ending: '毕业不是散场，下次换个城市碰杯'
    },
    createdAt: d(-168)
  }
];

const BILLS = [
  { _id: 'b_club_1', tripId: 't_club_djy', payerOpenid: 'mock_me', payerNickname: '旅行家小鹿', payerAvatar: avatar(64), amount: 80, title: '犀浦-青城山城际动车4人', category: '交通', involvedOpenids: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'], createdAt: d(-1, 9) },
  { _id: 'b_club_2', tripId: 't_club_djy', payerOpenid: 'mock_u3', payerNickname: '泡泡', payerAvatar: avatar(177), amount: 320, title: '青城山青旅4人间包房', category: '住宿', involvedOpenids: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'], createdAt: d(-1, 14) },
  { _id: 'b_club_3', tripId: 't_club_djy', payerOpenid: 'mock_u4', payerNickname: '老白', payerAvatar: avatar(338), amount: 216, title: '农家老腊肉团建聚餐', category: '餐饮', involvedOpenids: ['mock_me', 'mock_u3', 'mock_u4', 'mock_u5'], createdAt: d(-1, 19) },
  { _id: 'b_grad_1', tripId: 't_grad_cd', payerOpenid: 'mock_me', payerNickname: '旅行家小鹿', payerAvatar: avatar(64), amount: 160, title: '学士服与拍立得相纸', category: '其他', involvedOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'], createdAt: d(-174, 10) },
  { _id: 'b_grad_2', tripId: 't_grad_cd', payerOpenid: 'mock_u2', payerNickname: '阿澈', payerAvatar: avatar(91), amount: 108, title: '熊猫基地学生票4张', category: '门票', involvedOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'], createdAt: d(-173, 9) },
  { _id: 'b_grad_3', tripId: 't_grad_cd', payerOpenid: 'mock_u3', payerNickname: '泡泡', payerAvatar: avatar(177), amount: 296, title: '玉林路毕业夜小聚', category: '餐饮', involvedOpenids: ['mock_me', 'mock_u2', 'mock_u3', 'mock_u4'], createdAt: d(-174, 21) }
];

// ---------- 写入工具 ----------
async function setDoc(col, doc) {
  const { _id, ...data } = doc;
  await db.collection(col).doc(_id).set({ data });
}

/** 分批并发写入（set 幂等，无顺序依赖） */
async function setDocs(col, docs, batch = 20) {
  for (let i = 0; i < docs.length; i += batch) {
    await Promise.all(docs.slice(i, i + batch).map((d) => setDoc(col, d)));
  }
}

async function clearIds(col, ids) {
  for (let i = 0; i < ids.length; i += 50) {
    try {
      await db.collection(col).where({ _id: _.in(ids.slice(i, i + 50)) }).remove();
    } catch (e) {
      /* 文档不存在或忽略 */
    }
  }
}

// ---------- 行程互评（t_dali 演示数据） ----------
const REVIEWS = [
  { _id: 'rv_dali_1', tripId: 't_dali', fromOpenid: 'mock_u2', toOpenid: 'mock_me', dims: { punctual: 5, friendly: 5, safety: 5 }, comment: '全程靠谱，攻略做得好', createdAt: d(-20) },
  { _id: 'rv_dali_2', tripId: 't_dali', fromOpenid: 'mock_u3', toOpenid: 'mock_me', dims: { punctual: 4, friendly: 5, safety: 4 }, createdAt: d(-19) },
  { _id: 'rv_dali_3', tripId: 't_dali', fromOpenid: 'mock_u4', toOpenid: 'mock_u2', dims: { punctual: 5, friendly: 4, safety: 5 }, createdAt: d(-20) },
  { _id: 'rv_dali_4', tripId: 't_dali', fromOpenid: 'mock_me', toOpenid: 'mock_u2', dims: { punctual: 5, friendly: 4, safety: 5 }, comment: '摄影担当，稳', createdAt: d(-18) },
  { _id: 'rv_dali_5', tripId: 't_dali', fromOpenid: 'mock_u5', toOpenid: 'mock_u3', dims: { punctual: 3, friendly: 5, safety: 4 }, createdAt: d(-19) }
];

// ---------- 搭子广场双圈招募（与 src/data/square.ts 完全对齐） ----------
function buildSeedAuthorSnapshot(openid) {
  const u = openidOf(openid) || {};
  const sp = u.socialProfile || {};
  const tp = u.travelProfile || {};
  const privacy = u.privacy || {};
  const identity = u.identity === 'student' ? 'student' : 'public';
  const homeCity = sp.homeCity || tp.campusCity || '';
  const schoolDisplay =
    identity === 'student' && sp.university
      ? privacy.hideSchoolFull
        ? `${homeCity || '同城'}高校`
        : sp.university
      : '';
  return {
    openid: u._openid || openid,
    nickname: u.nickname || '',
    avatarUrl: u.avatarUrl || '',
    identity,
    schoolDisplay,
    homeCity,
    gradeOrRole: sp.gradeOrRole || '',
    ...(sp.sleepStyle ? { sleepStyle: sp.sleepStyle } : {}),
    ...(sp.mbti ? { mbti: sp.mbti } : {}),
    interestTags: Array.isArray(u.interestTags) ? [...u.interestTags] : [],
    budgetLevel: tp.budgetLevel || '',
    ...(u.trustProfile ? { trustProfile: u.trustProfile } : {})
  };
}

const RECRUITS = [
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
    applicantOpenids: ['mock_u3'],
    status: 'open',
    authorSnapshot: buildSeedAuthorSnapshot('mock_u2'),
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
    authorSnapshot: buildSeedAuthorSnapshot('mock_u5'),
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
    authorSnapshot: buildSeedAuthorSnapshot('mock_u3'),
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
    applicantOpenids: ['mock_u4'],
    status: 'open',
    authorSnapshot: buildSeedAuthorSnapshot('mock_u6'),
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
    authorSnapshot: buildSeedAuthorSnapshot('mock_u7'),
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
    authorSnapshot: buildSeedAuthorSnapshot('mock_u4'),
    createdAt: isoOffset(-36),
    updatedAt: isoOffset(-32)
  }
];

exports.main = async () => {
  const { OPENID } = cloud.getWXContext();
  const stats = { smokeTrips: 0, orphanUsers: 0, inserted: {} };

  // 1. 清除冒烟测试行程
  const smoke = await db.collection('trips').where({ title: '云链路冒烟测试' }).get();
  for (const t of smoke.data) {
    await db.collection('trips').doc(t._id).remove();
    stats.smokeTrips += 1;
  }

  // 2. 清除无 _openid 的孤儿用户
  const orphans = await db.collection('users').where({ _openid: _.exists(false) }).get();
  for (const u of orphans.data) {
    await db.collection('users').doc(u._id).remove();
    stats.orphanUsers += 1;
  }

  // 3. 幂等清理旧演示数据（并发）
  await Promise.all([
    clearIds('users', USERS.map((u) => u._id)),
    clearIds('trips', TRIPS.map((t) => t._id)),
    clearIds('itineraries', ITINERARIES.map((i) => i._id)),
    clearIds('votes', VOTES.map((v) => v._id)),
    clearIds('vote_records', VOTE_RECORDS.map((v) => v._id)),
    clearIds('checkins', CHECKINS.map((c) => c._id)),
    clearIds('stories', STORIES.map((s) => s._id)),
    clearIds('videopacks', VIDEO_PACKS.map((v) => v._id)),
    clearIds('bills', BILLS.map((b) => b._id)),
    clearIds('reviews', REVIEWS.map((r) => r._id)),
    clearIds('recruits', RECRUITS.map((r) => r._id))
  ]);

  // 4. 写入用户（含靠谱档案演示值：completedTrips=3 让星级展示生效；有互评按互评计算，u_6/u_7 保留演示值）
  const usersWithTrust = USERS.map((u) => {
    const mine = REVIEWS.filter((r) => r.toOpenid === u._openid);
    if (mine.length > 0) {
      const sum = mine.reduce((s, r) => s + r.dims.punctual + r.dims.friendly + r.dims.safety, 0);
      return {
        ...u,
        trustProfile: {
          completedTrips: 3,
          lastTripAt: d(-25),
          ratings: { sum, count: mine.length * 3 }
        }
      };
    }
    return {
      ...u,
      trustProfile: u.trustProfile || {
        completedTrips: 3,
        lastTripAt: d(-25),
        ratings: { sum: 0, count: 0 }
      }
    };
  });
  await setDocs('users', usersWithTrust);

  // 5. 写入行程（保留真实登录用户的演示行程成员身份，避免 MCP/控制台重跑时丢失权限）
  const demoOpenids = USERS.map((u) => u._openid);
  const realUsersRes = await db
    .collection('users')
    .where({ _openid: _.nin(demoOpenids) })
    .limit(10)
    .get();
  const realOpenids = [];
  const realUserAvatarMap = {};
  for (const ru of realUsersRes.data || []) {
    if (ru && typeof ru._openid === 'string' && ru._openid && !realOpenids.includes(ru._openid)) {
      realOpenids.push(ru._openid);
      if (ru.avatarUrl) realUserAvatarMap[ru._openid] = ru.avatarUrl;
    }
  }
  if (OPENID && !demoOpenids.includes(OPENID) && !realOpenids.includes(OPENID)) {
    realOpenids.push(OPENID);
  }
  const tripsToInsert = TRIPS.map((t) => {
    const memberOpenids = [...t.memberOpenids];
    const memberAvatars = [...t.memberAvatars];
    for (const ro of realOpenids) {
      if (!memberOpenids.includes(ro)) {
        memberOpenids.push(ro);
        memberAvatars.push(realUserAvatarMap[ro] || avatar(2026));
      }
    }
    return {
      ...t,
      memberOpenids,
      memberAvatars,
      memberCount: memberOpenids.length
    };
  });
  await setDocs('trips', tripsToInsert);

  // 6. 写入其余集合
  await Promise.all([
    setDocs('itineraries', ITINERARIES),
    setDocs('votes', VOTES),
    setDocs('vote_records', VOTE_RECORDS),
    setDocs('checkins', CHECKINS),
    setDocs('stories', STORIES),
    setDocs('videopacks', VIDEO_PACKS),
    setDocs('bills', BILLS),
    setDocs('reviews', REVIEWS),
    setDocs('recruits', RECRUITS)
  ]);
  stats.inserted = {
    users: USERS.length,
    trips: TRIPS.length,
    itineraries: ITINERARIES.length,
    votes: VOTES.length,
    vote_records: VOTE_RECORDS.length,
    checkins: CHECKINS.length,
    stories: STORIES.length,
    videopacks: VIDEO_PACKS.length,
    bills: BILLS.length,
    reviews: REVIEWS.length,
    recruits: RECRUITS.length
  };

  return { code: 0, message: 'ok', data: { openid: OPENID, ...stats } };
};
