const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const COLLECTIONS = [
  'users',
  'trips',
  'recommendations',
  'blindboxes',
  'votes',
  'vote_records',
  'itineraries',
  'checkins',
  'stories',
  'videopacks',
  'checklists',
  'bills',
  'reminders',
  'weathercache',
  'reviews',
  'planb',
  'guide_history',
  'ai_usage',
  'reports',
  'bookings',
  'trip_tasks',
  'item_comments',
  'recruits'
];

/**
 * 索引声明（2026-12-02 依据云函数查询形态全量梳理；已在环境 cloud1-d3gzdlhfm7897bdd6 执行生效）。
 * wx-server-sdk 不提供索引管理 API，本清单是索引的权威声明：
 * 重建环境 / 新环境时，按此清单在控制台或通过 CloudBase MCP（writeNoSqlDatabaseStructure
 * 的 CreateIndexes，字段格式一致）执行；改动查询形态时同步维护本清单。
 * unique 约束说明：users._openid 一账号一档案；stories/videopacks.tripId 一出行一篇（覆盖式 upsert 兜底）。
 */
const INDEXES = [
  { collection: 'users', name: 'openid_unique', unique: true, keys: [{ Name: '_openid', Direction: '1' }] },
  // trips：我的出行（memberOpenids 含我 + updatedAt 倒序）；reminder_scan 扫未结束行程
  { collection: 'trips', name: 'memberOpenids_1_updatedAt_-1', unique: false, keys: [{ Name: 'memberOpenids', Direction: '1' }, { Name: 'updatedAt', Direction: '-1' }] },
  { collection: 'trips', name: 'status', unique: false, keys: [{ Name: 'status', Direction: '1' }] },
  // trips：软删过滤（listMyTrips 的 deletedAt 不存在查询 / 清理候选的存在性查询）；稀疏软删索引（声明口径与现有清单一致——本清单不表达 sparse，创建时可在控制台勾选）
  { collection: 'trips', name: 'deletedAt_1', unique: false, keys: [{ Name: 'deletedAt', Direction: '1' }] },
  // reports：管理页按状态分页；按被举报对象定位（2026-12-03 R5-M2 T14）
  { collection: 'reports', name: 'status_1_createdAt_-1', unique: false, keys: [{ Name: 'status', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'reports', name: 'targetType_1_targetId_1', unique: false, keys: [{ Name: 'targetType', Direction: '1' }, { Name: 'targetId', Direction: '1' }] },
  // votes：详情聚合、落锁扫描、Plan B 幂等
  { collection: 'votes', name: 'tripId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }] },
  { collection: 'votes', name: 'tripId_1_createdAt_-1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'votes', name: 'status', unique: false, keys: [{ Name: 'status', Direction: '1' }] },
  { collection: 'votes', name: 'tripId_1_planBId_1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'planBId', Direction: '1' }] },
  // vote_records：我的选票（改票撤旧投新）
  { collection: 'vote_records', name: 'voteId_openid', unique: false, keys: [{ Name: 'voteId', Direction: '1' }, { Name: '_openid', Direction: '1' }] },
  // itineraries：按 天/顺序 读；投票项幂等
  { collection: 'itineraries', name: 'tripId_dayIndex_seq', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'dayIndex', Direction: '1' }, { Name: 'seq', Direction: '1' }] },
  { collection: 'itineraries', name: 'tripId_fromVoteId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'fromVoteId', Direction: '1' }] },
  // checkins：动态流/统计按 行程+时间；同项限 1 条
  { collection: 'checkins', name: 'tripId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }] },
  { collection: 'checkins', name: 'tripId_1_checkedAt_-1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'checkedAt', Direction: '-1' }] },
  { collection: 'checkins', name: 'tripId_itineraryId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'itineraryId', Direction: '1' }] },
  // checklists：每人每行程一份
  { collection: 'checklists', name: 'tripId_ownerOpenid', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'ownerOpenid', Direction: '1' }] },
  // bills：流水按 行程+时间
  { collection: 'bills', name: 'tripId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }] },
  { collection: 'bills', name: 'tripId_1_createdAt_-1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  // reminders：我的提醒倒序；scan 幂等键
  { collection: 'reminders', name: 'targetOpenids_1', unique: false, keys: [{ Name: 'targetOpenids', Direction: '1' }] },
  { collection: 'reminders', name: 'tripId_type', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'type', Direction: '1' }] },
  { collection: 'reminders', name: 'tripId_1_fireAt_-1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'fireAt', Direction: '-1' }] },
  // reviews：详情聚合 + 已评集合（曾缺索引导致全表扫描）
  { collection: 'reviews', name: 'tripId_1_fromOpenid_1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'fromOpenid', Direction: '1' }] },
  // recommendations：24h 缓存命中与「换一批」清理
  { collection: 'recommendations', name: 'inputTags_1_createdAt_-1', unique: false, keys: [{ Name: 'inputTags', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  // blindboxes：R5-M2 盲盒补全（记录续开按 我的+时间倒序；抽取幂等按 drawKey 判重）
  { collection: 'blindboxes', name: '_openid_1_createdAt_-1', unique: false, keys: [{ Name: '_openid', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'blindboxes', name: 'drawKey_1_createdAt_-1', unique: false, keys: [{ Name: 'drawKey', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'stories', name: 'tripId_unique', unique: true, keys: [{ Name: 'tripId', Direction: '1' }] },
  { collection: 'videopacks', name: 'tripId_unique', unique: true, keys: [{ Name: 'tripId', Direction: '1' }] },
  // planb：每行程最新一条
  { collection: 'planb', name: 'tripId', unique: false, keys: [{ Name: 'tripId', Direction: '1' }] },
  // weathercache：cityKey 3h TTL 缓存
  { collection: 'weathercache', name: 'cityKey', unique: false, keys: [{ Name: 'cityKey', Direction: '1' }] },
  // guide_history：历史版本按 行程+时间（保留最近 10 版）
  { collection: 'guide_history', name: 'tripId_openid', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: '_openid', Direction: '1' }] },
  { collection: 'guide_history', name: 'tripId_createdAt', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  // ai_usage：R5-M1 用量审计与限频（我的当日用量 / 日结告警按时间倒序 / 按动作统计；N11：三条待在环境实际创建后回验）
  { collection: 'ai_usage', name: 'openid_1_createdAt_-1', unique: false, keys: [{ Name: '_openid', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'ai_usage', name: 'createdAt_-1', unique: false, keys: [{ Name: 'createdAt', Direction: '-1' }] },
  { collection: 'ai_usage', name: 'action_1_createdAt_-1', unique: false, keys: [{ Name: 'action', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  // bookings：R5-M3 预约票据（列表与票据提醒按 行程+开始时间）
  { collection: 'bookings', name: 'tripId_1_startAt_1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'startAt', Direction: '1' }] },
  // trip_tasks：R5-M3 分工任务（按 行程+完成态+截止）
  { collection: 'trip_tasks', name: 'tripId_1_done_1_dueAt_1', unique: false, keys: [{ Name: 'tripId', Direction: '1' }, { Name: 'done', Direction: '1' }, { Name: 'dueAt', Direction: '1' }] },
  // item_comments：R5-M3 点位评论（按 行程项+时间）
  { collection: 'item_comments', name: 'itineraryId_1_createdAt_1', unique: false, keys: [{ Name: 'itineraryId', Direction: '1' }, { Name: 'createdAt', Direction: '1' }] },
  // recruits：Stage 4 双圈搭子广场（按圈层+状态+创建时间倒序；按发布者+创建时间倒序）
  { collection: 'recruits', name: 'scope_1_status_1_createdAt_-1', unique: false, keys: [{ Name: 'scope', Direction: '1' }, { Name: 'status', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] },
  { collection: 'recruits', name: '_openid_1_createdAt_-1', unique: false, keys: [{ Name: '_openid', Direction: '1' }, { Name: 'createdAt', Direction: '-1' }] }
];

exports.main = async (event) => {
  const { action = 'init' } = event || {};
  try {
    // 查看索引权威清单（不改库）
    if (action === 'printIndexes') {
      return { code: 0, message: 'ok', data: { indexes: INDEXES } };
    }
    const created = [];
    const existed = [];
    const failed = [];
    for (const name of COLLECTIONS) {
      try {
        await db.createCollection(name);
        created.push(name);
      } catch (e) {
        if (String(e.errCode) === '-502001' || /exists|已存在/i.test(e.message || '')) {
          existed.push(name);
        } else {
          failed.push(`${name}: ${e.message || e.errMsg}`);
        }
      }
    }
    return {
      code: 0,
      message: 'ok',
      data: { created, existed, failed, indexCount: INDEXES.length }
    };
  } catch (e) {
    return { code: 1, message: e.message || '服务异常', data: null };
  }
};
