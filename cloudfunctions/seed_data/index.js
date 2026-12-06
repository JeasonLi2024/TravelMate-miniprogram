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
const pic = (id, w, h) => `https://picsum.photos/id/${id}/${w}/${h}`;
const avatar = (id) => pic(id, 200, 200);

// ---------- 用户 ----------
const USERS = [
  { _id: 'u_me', _openid: 'mock_me', nickname: '旅行家小鹿', avatarUrl: avatar(64), interestTags: ['美食寻味', '人文古迹', '城市漫游'], createdAt: d(-300) },
  { _id: 'u_2', _openid: 'mock_u2', nickname: '阿澈', avatarUrl: avatar(91), interestTags: ['自然风光', '徒步登山', '露营星空'], createdAt: d(-280) },
  { _id: 'u_3', _openid: 'mock_u3', nickname: '泡泡', avatarUrl: avatar(177), interestTags: ['美食寻味', '摄影出片', '小众秘境'], createdAt: d(-260) },
  { _id: 'u_4', _openid: 'mock_u4', nickname: '老白', avatarUrl: avatar(338), interestTags: ['人文古迹', '博物馆控', '夜市烟火气'], createdAt: d(-240) },
  { _id: 'u_5', _openid: 'mock_u5', nickname: '桃子', avatarUrl: avatar(1027), interestTags: ['海岛度假', '温泉疗愈', '亲子同游'], createdAt: d(-220) }
];
const openidOf = (openid) => USERS.find((u) => u._openid === openid);

// ---------- 行程 ----------
const TRIPS = [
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
  item('it_q4_1', 't_qinghai', 4, 'morning', 1, '返程西宁 · 莫家街', 'food', 120, { lat: 36.62, lng: 101.78, checked: ['mock_me', 'mock_u4', 'mock_u5'] })
];

// ---------- 投票 ----------
const VOTES = [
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
  checkin('ck_k6', 't_kangding', 'mock_me', 'it_k3_1', '折多山观景台', 30.02, 101.88, false, [1044], '垭口经幡与云海', d(0, 9))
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
  }
];

// ---------- 写入工具 ----------
async function setDoc(col, doc) {
  const { _id, ...data } = doc;
  await db.collection(col).doc(_id).set({ data });
}

/** 分批并发写入（set 幂等，无顺序依赖） */
async function setDocs(col, docs, batch = 8) {
  for (let i = 0; i < docs.length; i += batch) {
    await Promise.all(docs.slice(i, i + batch).map((d) => setDoc(col, d)));
  }
}

async function clearIds(col, ids) {
  for (const id of ids) {
    try {
      await db.collection(col).doc(id).remove();
    } catch (e) {
      /* 文档不存在则忽略 */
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
    clearIds('reviews', REVIEWS.map((r) => r._id))
  ]);

  // 4. 写入用户（含靠谱档案演示值：completedTrips=3 让星级展示生效；评分为纯互评口径）
  const usersWithTrust = USERS.map((u) => {
    const mine = REVIEWS.filter((r) => r.toOpenid === u._openid);
    const sum = mine.reduce((s, r) => s + r.dims.punctual + r.dims.friendly + r.dims.safety, 0);
    return {
      ...u,
      trustProfile: {
        completedTrips: 3,
        lastTripAt: d(-25),
        ratings: { sum, count: mine.length * 3 }
      }
    };
  });
  await setDocs('users', usersWithTrust);

  // 5. 写入行程（把当前真实用户加入成员，否则列表查不到）
  for (const t of TRIPS) {
    if (!t.memberOpenids.includes(OPENID)) {
      t.memberOpenids.push(OPENID);
      t.memberAvatars.push(avatar(2026));
    }
    t.memberCount = t.memberOpenids.length;
  }
  await setDocs('trips', TRIPS);

  // 6. 写入其余集合
  await Promise.all([
    setDocs('itineraries', ITINERARIES),
    setDocs('votes', VOTES),
    setDocs('vote_records', VOTE_RECORDS),
    setDocs('checkins', CHECKINS),
    setDocs('stories', STORIES),
    setDocs('videopacks', VIDEO_PACKS),
    setDocs('reviews', REVIEWS)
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
    reviews: REVIEWS.length
  };

  return { code: 0, message: 'ok', data: { openid: OPENID, ...stats } };
};
