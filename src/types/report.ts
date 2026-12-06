// ============================================
// 举报与拉黑（R5 §5.6 / 极简管理页 §5.9）
// 与 reports 云函数、mock 保持一致
// ============================================

/** 举报对象类型（user 型 targetId 即 openid） */
export type ReportTargetType = 'user' | 'trip' | 'checkin' | 'vote' | 'comment';

/** 举报原因枚举（与云端 REPORT_REASONS 一致） */
export const REPORT_REASONS = ['骚扰', '不当内容', '诈骗引流', '其他'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** 举报状态 */
export type ReportStatus = 'pending' | 'handled' | 'dismissed';

/** 举报记录 */
export interface ReportRecord {
  _id: string;
  /** 举报人 openid（平台注入） */
  _openid: string;
  reporterOpenid: string;
  targetType: ReportTargetType;
  targetId: string;
  /** 关联出行（打卡/投票类举报附带） */
  tripId?: string;
  reason: ReportReason;
  /** 补充说明（≤200 字，可能缺省） */
  detail?: string;
  status: ReportStatus;
  createdAt: string;
  /** 管理端处理后回填 */
  handledAt?: string;
  handledBy?: string;
}

/** 举报抽屉的目标描述（调用方组装） */
export interface ReportTarget {
  type: ReportTargetType;
  id: string;
  tripId?: string;
  label: string;
}
