// ============================================
// 足迹长图（T16）：羊皮纸底 + 双线边框 + 逐日点位清单
// 纯绘制 / 尺寸逻辑，供行程地图与活点地图回放页共用；
// canvas 无法引用 SCSS 变量，配色写与令牌同值的字面量（AGENTS 1.2 例外）
// ============================================
import { roundRectPath, wrapCanvasText } from './canvasExport';
import type { Trip, ItineraryItem } from '../types';

/** 足迹长图 canvas id（页面级唯一；两个使用页各自独立渲染） */
export const POSTER_CANVAS_ID = 'footprintPoster';

/** 配色（与设计令牌同值） */
export const POSTER_COLORS = {
  bg: '#F3E9D2', // $color-bg-parchment
  primary: '#2E4B3F', // $color-primary
  accent: '#B98E5F', // $color-accent
  text: '#33302B', // $color-text-primary
  sub: '#8B857A' // $color-text-secondary
};

export interface PosterDay {
  day: number;
  names: string[];
  more: number;
  total: number;
}

/** 逐日点位清单（每天最多 8 个点名，超出记 more；最多 15 天） */
export function buildPosterDays(itineraries: ItineraryItem[]): PosterDay[] {
  const byDay = new Map<number, PosterDay>();
  itineraries
    .filter((i) => i.poiName)
    .slice()
    .sort((a, b) => a.dayIndex - b.dayIndex || (a.seq || 0) - (b.seq || 0))
    .forEach((i) => {
      const e = byDay.get(i.dayIndex) || { day: i.dayIndex, names: [], more: 0, total: 0 };
      e.total += 1;
      if (e.names.length < 8) e.names.push(String(i.poiName));
      else e.more += 1;
      byDay.set(i.dayIndex, e);
    });
  return Array.from(byDay.values())
    .sort((a, b) => a.day - b.day)
    .slice(0, 15);
}

/** 画布尺寸：宽 750，高度按天数 / 点位数动态计算（上限 3800） */
export function calcPosterSize(days: PosterDay[]): { W: number; H: number } {
  const blocks = days.reduce(
    (sum, d) => sum + 50 + d.names.length * 40 + (d.more > 0 ? 34 : 0) + 18,
    0
  );
  const H = Math.min(3800, Math.max(1200, 322 + blocks + 170));
  return { W: 750, H };
}

/** 预览显示尺寸（宽 260，按画布比例；高度下限 320） */
export function posterDisplaySize(size: { W: number; H: number }): { w: number; h: number } {
  return { w: 260, h: Math.max(320, Math.round((260 * size.H) / size.W)) };
}

/** 足迹长图绘制（羊皮纸底 + 双线边框 + 逐日清单；绘制模式对齐 BlindboxCard） */
export function drawFootprintPoster(
  ctx: any,
  W: number,
  H: number,
  trip: Trip,
  days: PosterDay[]
) {
  ctx.fillStyle = POSTER_COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = POSTER_COLORS.accent;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 28, 28, W - 56, H - 56, 24);
  ctx.stroke();
  ctx.lineWidth = 1;
  roundRectPath(ctx, 40, 40, W - 80, H - 80, 18);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = POSTER_COLORS.accent;
  ctx.font = '26px "PingFang SC", sans-serif';
  ctx.fillText('足 迹 长 图', W / 2, 116);

  const titleLine = wrapCanvasText(ctx, trip.title || '旅行足迹', W - 180, 1)[0] || '';
  ctx.fillStyle = POSTER_COLORS.primary;
  ctx.font = 'bold 56px "Times New Roman", "Songti SC", "SimSun", serif';
  ctx.fillText(titleLine, W / 2, 190);

  const dateText = trip.startDate
    ? `${trip.startDate}${trip.endDate && trip.endDate !== trip.startDate ? ` 至 ${trip.endDate}` : ''}`
    : '';
  ctx.fillStyle = POSTER_COLORS.sub;
  ctx.font = '26px "PingFang SC", sans-serif';
  ctx.fillText(
    [trip.destination?.city, dateText].filter(Boolean).join(' · '),
    W / 2,
    238
  );

  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(110, 282);
  ctx.lineTo(W - 110, 282);
  ctx.stroke();

  let y = 322;
  ctx.textAlign = 'left';
  days.forEach((d) => {
    ctx.fillStyle = POSTER_COLORS.accent;
    ctx.beginPath();
    ctx.arc(84, y - 11, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = POSTER_COLORS.primary;
    ctx.font = 'bold 30px "Times New Roman", "Songti SC", "SimSun", serif';
    ctx.fillText(`第 ${d.day} 天`, 104, y);
    ctx.fillStyle = POSTER_COLORS.sub;
    ctx.font = '22px "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${d.total} 个点位`, W - 84, y);
    ctx.textAlign = 'left';
    y += 50;
    d.names.forEach((name) => {
      ctx.fillStyle = POSTER_COLORS.accent;
      ctx.beginPath();
      ctx.arc(108, y - 9, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = POSTER_COLORS.text;
      ctx.font = '26px "PingFang SC", sans-serif';
      ctx.fillText(wrapCanvasText(ctx, name, W - 240, 1)[0] || name, 126, y);
      y += 40;
    });
    if (d.more > 0) {
      ctx.fillStyle = POSTER_COLORS.sub;
      ctx.font = '22px "PingFang SC", sans-serif';
      ctx.fillText(`…还有 ${d.more} 个点位`, 126, y);
      y += 34;
    }
    y += 18;
  });

  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.beginPath();
  ctx.moveTo(110, y + 10);
  ctx.lineTo(W - 110, y + 10);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = POSTER_COLORS.sub;
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText('— 轻行搭子 · 足迹长图 —', W / 2, y + 62);
}
