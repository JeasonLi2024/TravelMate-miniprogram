// ============================================
// 格式化工具：日期、时长、文本
// ============================================
import dayjs from 'dayjs';
import type { IconName } from '../components/Icon/icons';
import { POI_TYPE_OPTIONS } from './constants';

/** 日期格式化：MM月DD日 */
export function formatDate(date: string | Date): string {
  return dayjs(date).format('M月D日');
}

/** 日期格式化：YYYY年M月D日 */
export function formatDateFull(date: string | Date): string {
  return dayjs(date).format('YYYY年M月D日');
}

/** 日期区间：M月D日 - M月D日（跨年时带年份） */
export function formatDateRange(start: string | Date, end: string | Date): string {
  const s = dayjs(start);
  const e = dayjs(end);
  if (s.year() !== e.year()) {
    return `${s.format('YYYY年M月D日')} - ${e.format('YYYY年M月D日')}`;
  }
  return `${s.format('M月D日')} - ${e.format('M月D日')}`;
}

/** 两个日期间的天数（含首尾） */
export function diffDays(start: string | Date, end: string | Date): number {
  return dayjs(end).diff(dayjs(start), 'day') + 1;
}

/** 分钟转文本：90 → "1.5小时" / 45 → "45分钟" */
export function minutesToText(minutes: number): string {
  if (minutes <= 0) return '—';
  if (minutes < 60) return `${minutes}分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}小时` : `${h}小时${m}分`;
}

/** 相对时间：3分钟前 / 2小时前 / 昨天 / M月D日 */
export function timeAgo(date: string | Date): string {
  const d = dayjs(date);
  const now = dayjs();
  const diffMin = now.diff(d, 'minute');
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHour = now.diff(d, 'hour');
  if (diffHour < 24) return `${diffHour}小时前`;
  const diffDay = now.diff(d, 'day');
  if (diffDay === 1) return '昨天';
  if (diffDay < 7) return `${diffDay}天前`;
  return d.format('M月D日');
}

/** 倒计时文本：截止到目标时间的剩余时间 */
export function countdownText(deadline: string | Date): string {
  const diff = dayjs(deadline).diff(dayjs(), 'minute');
  if (diff <= 0) return '已截止';
  if (diff < 60) return `${diff}分钟后截止`;
  const h = Math.floor(diff / 60);
  if (h < 24) return `${h}小时后截止`;
  return `${Math.floor(h / 24)}天后截止`;
}

/** 时段中文 */
export function timeSlotText(slot: string): string {
  const map: Record<string, string> = {
    morning: '上午',
    afternoon: '下午',
    evening: '晚间'
  };
  return map[slot] || slot;
}

/** 点位类型中文与图标（复用 POI_TYPE_OPTIONS 的 IconName 映射，消灭双份维护） */
export function poiTypeMeta(type: string): { label: string; icon: IconName } {
  const hit = POI_TYPE_OPTIONS.find((o) => o.value === type);
  if (hit) return { label: hit.label, icon: hit.icon };
  return { label: type, icon: 'pin' };
}

/** 截断文本 */
export function truncate(text: string, maxLen: number): string {
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}
