// ============================================
// Mock：reports 云函数（createReport / listReports / resolveReport）
// 内存数组模拟；H5 无管理员环境变量，管理端接口直接放行（admin bypass）
// ============================================
import dayjs from 'dayjs';
import { CHECKINS, ME } from './_db';
import {
  REPORT_REASONS,
  type ReportRecord,
  type ReportStatus,
  type ReportTargetType
} from '@/types/report';

const ME_OPENID = 'mock_me';
const PAGE_SIZE = 20;

const TARGET_TYPES: ReportTargetType[] = ['user', 'trip', 'checkin', 'vote', 'comment'];

interface Payload {
  action: string;
  payload?: Record<string, any>;
}

const delay = <T>(result: T, ms = 300): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(result), ms));

// 内存举报池（模块级，页面刷新即重置，与其他 mock 一致）
const REPORTS: ReportRecord[] = [];

export default function reportsHandler(data: Payload) {
  const action = data?.action;
  const p = data?.payload || {};

  switch (action) {
    case 'createReport': {
      const { targetType, targetId, tripId, reason, detail } = p;
      if (!TARGET_TYPES.includes(targetType)) {
        throw new Error('举报对象类型不合法');
      }
      const tid = typeof targetId === 'string' ? targetId.trim() : '';
      if (!tid) throw new Error('缺少举报对象');
      if (!REPORT_REASONS.includes(reason)) throw new Error('举报原因不合法');
      const doc: ReportRecord = {
        _id: `rp_${Date.now().toString(36)}`,
        _openid: ME_OPENID,
        reporterOpenid: ME_OPENID,
        targetType,
        targetId: tid,
        ...(typeof tripId === 'string' && tripId ? { tripId } : {}),
        reason,
        detail: String(detail || '').trim().slice(0, 200) || undefined,
        status: 'pending',
        createdAt: dayjs().toISOString()
      };
      REPORTS.unshift(doc);
      return delay({ ...doc });
    }

    case 'listReports': {
      // H5 admin bypass：不做 ADMIN_OPENID 校验
      const status: ReportStatus = ['pending', 'handled', 'dismissed'].includes(p.status)
        ? p.status
        : 'pending';
      const page = Math.max(1, Number(p.page) || 1);
      const all = REPORTS.filter((r) => r.status === status);
      const list = all
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
        .map((r) => ({ ...r }));
      return delay({ list, total: all.length, page });
    }

    case 'resolveReport': {
      // H5 admin bypass：不做 ADMIN_OPENID 校验
      const { reportId, decision, hideContent } = p;
      const report = REPORTS.find((r) => r._id === reportId);
      if (!report) throw new Error('举报不存在');
      if (!['handled', 'dismissed'].includes(decision)) throw new Error('处理结果不合法');
      report.status = decision;
      report.handledAt = dayjs().toISOString();
      report.handledBy = ME.nickname;
      // 下架内容：打卡目标置 hidden（与云端口径一致）；评论集合 M3 才有，跳过
      if (hideContent === true && report.targetType === 'checkin') {
        const target = CHECKINS.find((c) => c._id === report.targetId) as any;
        if (target) target.hidden = true;
      }
      return delay({ ...report });
    }

    default:
      throw new Error(`未知 action: ${action}`);
  }
}
