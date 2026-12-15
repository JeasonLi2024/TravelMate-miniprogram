import React, { useEffect, useState, useRef } from 'react';
import { View, Text, Image, Canvas } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import { tripApi, statsApi } from '@/services/api';
import {
  saveCanvasToAlbum,
  downloadDataUrlPng,
  loadBrowserImage,
  roundRectPath,
  wrapCanvasText
} from '@/utils/canvasExport';
import { findCampusTemplate, type CampusTripTemplate } from '@/utils/constants';
import type { Trip, TripStats } from '@/types';
import styles from './index.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

// 画布逻辑尺寸（px）
const W = 750;
const H = 1260;

// canvas 无法引用 SCSS 变量，写与令牌同值的字面量（AGENTS 1.2 例外，注明对应令牌）
const COLORS = {
  bg: '#F3E9D2', // $color-bg-parchment 羊皮纸底
  primary: '#2E4B3F', // $color-primary 墨绿
  accent: '#B98E5F', // $color-accent 赭石金
  text: '#5A4A2F', // 暖棕正文字色
  sub: '#8B857A', // $color-text-secondary 灰褐
  white: '#FFFDF7',
  frameBg: '#EDE0C4' // 羊皮纸相框底
};

interface PhotoSlot {
  url: string;
  label: string;
}

interface PosterData {
  trip: Trip;
  stats: TripStats;
  photos: string[];
  photoSlots: PhotoSlot[];
}

function getPosterCopy(city: string, tpl: CampusTripTemplate | null): { quote: string; foot: string } {
  const key = tpl?.key as string | undefined;
  let quote = `「${city}，我们下次再见」`;
  if (key === 'graduation') {
    quote = `「青春不散场，${city}我们毕业后再聚」`;
  } else if (key === 'club' || key === 'club_team') {
    quote = '「并肩出发的每一步，都是最好的社团回忆」';
  } else if (key === 'weekend') {
    quote = `「逃离早八的周末，${city}下次见」`;
  }
  const foot = tpl
    ? '— 出行搭子 · 校园青春纪念册 —'
    : '— 出行搭子 · 和搭子们把日子过成旅途 —';
  return { quote, foot };
}

function drawParchmentPhotoFallback(
  ctx: any,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  isCampus: boolean
) {
  ctx.fillStyle = COLORS.frameBg;
  roundRectPath(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(185,142,95,0.55)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, x, y, w, h, 12);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(185,142,95,0.3)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 14, y + 14, w - 28, h - 28, 8);
  ctx.stroke();

  // 小装饰菱形标记
  const cx = x + w / 2;
  const cy = y + h / 2 - 40;
  ctx.fillStyle = COLORS.accent;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx + 8, cy);
  ctx.lineTo(cx, cy + 8);
  ctx.lineTo(cx - 8, cy);
  ctx.closePath();
  ctx.fill();

  const mainText = label || (isCampus ? '校园同行记忆' : '旅途定格');
  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.text;
  ctx.font = 'bold 26px "Times New Roman", "Songti SC", "SimSun", serif';
  const lines = wrapCanvasText(ctx, mainText, w - 52, 2);
  const startY = lines.length > 1 ? y + h / 2 : y + h / 2 + 10;
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * 34);
  });

  if (label) {
    ctx.fillStyle = COLORS.sub;
    ctx.font = '20px "PingFang SC", sans-serif';
    ctx.fillText(isCampus ? '校园同行记忆' : '手账留影', cx, startY + lines.length * 34 + 10);
  }
}

/** 共用海报纯绘制函数（weapp Canvas 2D 与 H5 离屏 HTMLCanvasElement 共用） */
export async function renderPosterCanvas(
  ctx: any,
  width: number,
  height: number,
  d: PosterData,
  loadImgFn: (src: string) => Promise<any>,
  skipImages = false
): Promise<void> {
  const { trip, stats } = d;
  const tpl = findCampusTemplate(trip.sourceType, trip.sourceRefId);
  const cityName = trip.destination?.city || '未知城市';

  // 羊皮纸底 + 双线装饰边框
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 28, 28, width - 56, height - 56, 24);
  ctx.stroke();
  ctx.lineWidth = 1;
  roundRectPath(ctx, 40, 40, width - 80, height - 80, 18);
  ctx.stroke();

  // 顶部校园场景徽章或常规标题
  ctx.textAlign = 'center';
  if (tpl) {
    const badgeText = `校园记忆 · ${tpl.label}`;
    ctx.font = 'bold 22px "PingFang SC", sans-serif';
    const textW = ctx.measureText(badgeText).width;
    const pillW = Math.max(220, textW + 56);
    const pillH = 42;
    const pillX = (width - pillW) / 2;
    const pillY = 64;
    ctx.fillStyle = COLORS.primary;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 21);
    ctx.fill();
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 2;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 21);
    ctx.stroke();
    ctx.fillStyle = COLORS.white;
    ctx.fillText(badgeText, width / 2, pillY + 29);
  } else {
    ctx.fillStyle = COLORS.accent;
    ctx.font = '26px "PingFang SC", sans-serif';
    ctx.fillText('旅 程 纪 念', width / 2, 96);
  }

  // 封面大字（城市）
  ctx.fillStyle = COLORS.primary;
  ctx.font = 'bold 84px "Times New Roman", "Songti SC", "SimSun", serif';
  ctx.fillText(wrapCanvasText(ctx, cityName, width - 160, 1)[0] || cityName, width / 2, 182);

  // 标题与日期
  ctx.fillStyle = COLORS.text;
  ctx.font = '30px "PingFang SC", sans-serif';
  ctx.fillText(wrapCanvasText(ctx, trip.title || '', width - 160, 1)[0] || '', width / 2, 236);
  ctx.fillStyle = COLORS.sub;
  ctx.font = '24px "PingFang SC", sans-serif';
  ctx.fillText(`${trip.startDate}  —  ${trip.endDate}`, width / 2, 276);

  // 同行搭子签名条
  const memberNames = (trip.members || []).map((m) => m.nickname).filter(Boolean);
  if (memberNames.length > 0) {
    const shown = memberNames.slice(0, 6).join(' · ');
    const memberLine = `同行搭子：${shown}${memberNames.length > 6 ? ' …' : ''}`;
    ctx.fillStyle = COLORS.primary;
    ctx.font = '22px "PingFang SC", sans-serif';
    ctx.fillText(wrapCanvasText(ctx, memberLine, width - 140, 1)[0] || memberLine, width / 2, 316);
  }

  // 四格统计
  const statsCells: { num: string; label: string }[] = [
    { num: `${stats.days}`, label: '天' },
    { num: `${stats.checkinCount}`, label: '打卡' },
    { num: `${stats.photoCount}`, label: '照片' },
    { num: `${stats.mileageKm}`, label: 'km 里程' }
  ];
  const cellW = (width - 120) / 4;
  statsCells.forEach((c, i) => {
    const cx = 60 + cellW * i + cellW / 2;
    ctx.fillStyle = COLORS.accent;
    ctx.font = 'bold 50px "Times New Roman", "Songti SC", "SimSun", serif';
    ctx.fillText(c.num, cx, 388);
    ctx.fillStyle = COLORS.sub;
    ctx.font = '22px "PingFang SC", sans-serif';
    ctx.fillText(c.label, cx, 424);
    if (i < 3) {
      ctx.strokeStyle = 'rgba(185,142,95,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(60 + cellW * (i + 1), 358);
      ctx.lineTo(60 + cellW * (i + 1), 418);
      ctx.stroke();
    }
  });

  // 分隔线
  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(120, 452);
  ctx.lineTo(width - 120, 452);
  ctx.stroke();

  // 2×2 照片网格
  const gridTop = 478;
  const gap = 14;
  const photoW = (width - 60 * 2 - gap) / 2;
  const photoH = 295;
  const slots: PhotoSlot[] =
    d.photoSlots && d.photoSlots.length > 0
      ? d.photoSlots.slice(0, 4)
      : d.photos.slice(0, 4).map((url) => ({ url, label: '' }));

  for (let i = 0; i < slots.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 60 + col * (photoW + gap);
    const y = gridTop + row * (photoH + gap);
    let drawn = false;
    if (!skipImages) {
      try {
        const img = await loadImgFn(slots[i].url);
        ctx.save();
        roundRectPath(ctx, x, y, photoW, photoH, 12);
        ctx.clip();
        ctx.fillStyle = COLORS.white;
        ctx.fillRect(x, y, photoW, photoH);
        const scale = Math.max(photoW / img.width, photoH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, x + (photoW - dw) / 2, y + (photoH - dh) / 2, dw, dh);
        ctx.restore();
        drawn = true;
      } catch {
        drawn = false;
      }
    }
    if (!drawn) {
      drawParchmentPhotoFallback(ctx, x, y, photoW, photoH, slots[i].label, Boolean(tpl));
    }
  }

  if (slots.length === 0) {
    const emptyW = width - 120;
    const emptyH = photoH * 2 + gap;
    ctx.fillStyle = COLORS.frameBg;
    roundRectPath(ctx, 60, gridTop, emptyW, emptyH, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(185,142,95,0.55)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, 60, gridTop, emptyW, emptyH, 14);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(185,142,95,0.3)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, 76, gridTop + 16, emptyW - 32, emptyH - 32, 10);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 30px "Times New Roman", "Songti SC", "SimSun", serif';
    ctx.fillText(tpl ? '校园同行记忆' : '这一次，把回忆留在心里', width / 2, gridTop + emptyH / 2 - 8);
    ctx.fillStyle = COLORS.sub;
    ctx.font = '22px "PingFang SC", sans-serif';
    ctx.fillText(`${cityName} · 旅途记忆`, width / 2, gridTop + emptyH / 2 + 36);
  }

  // 结语与落款
  const afterGrid = gridTop + photoH * 2 + gap;
  const { quote, foot } = getPosterCopy(cityName, tpl);
  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.text;
  ctx.font = '28px "PingFang SC", sans-serif';
  ctx.fillText(wrapCanvasText(ctx, quote, width - 110, 1)[0] || quote, width / 2, afterGrid + 64);
  ctx.fillStyle = COLORS.sub;
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText(foot, width / 2, afterGrid + 112);
}

const PosterPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';

  const [data, setData] = useState<PosterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [h5DataUrl, setH5DataUrl] = useState('');
  const canvasNodeRef = useRef<any>(null);

  /** 挑选照片：照片数最多的行程项优先，最多 4 张并附带打卡地名 */
  const pickPhotoSlots = (stats: TripStats): PhotoSlot[] => {
    const ranked = [...(stats.checkins || [])]
      .filter((c) => (c.photoUrls || []).length > 0)
      .sort((a, b) => (b.photoUrls || []).length - (a.photoUrls || []).length);
    const slots: PhotoSlot[] = [];
    const seen = new Set<string>();
    ranked.forEach((c) => {
      if (slots.length >= 4) return;
      (c.photoUrls || []).forEach((u) => {
        if (slots.length < 4 && !seen.has(u)) {
          seen.add(u);
          slots.push({ url: u, label: c.poiName || '' });
        }
      });
    });
    return slots;
  };

  /** cloud:// 转 https 临时链接 */
  const resolveUrls = async (urls: string[]): Promise<string[]> => {
    if (!isWeapp) return urls;
    const cloudIds = urls.filter((u) => u.startsWith('cloud://'));
    if (cloudIds.length === 0) return urls;
    try {
      const res = await Taro.cloud.getTempFileURL({ fileList: cloudIds });
      const map = new Map<string, string>();
      res.fileList.forEach((f: any) => {
        if (f.tempFileURL) map.set(f.fileID, f.tempFileURL);
      });
      return urls.map((u) => map.get(u) || u);
    } catch {
      return urls;
    }
  };

  const load = async () => {
    try {
      const [trip, stats] = await Promise.all([
        tripApi.getTrip(tripId),
        statsApi.getTripStats(tripId)
      ]);
      const rawSlots = pickPhotoSlots(stats);
      const photos = await resolveUrls(rawSlots.map((s) => s.url));
      const photoSlots = rawSlots.map((s, idx) => ({ url: photos[idx] || s.url, label: s.label }));
      setData({ trip, stats, photos, photoSlots });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tripId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  // ---------- Canvas 绘制 ----------
  const loadWeappImage = (canvas: any, src: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  const drawWeapp = (d: PosterData) => {
    const query = Taro.createSelectorQuery();
    query
      .select('#poster')
      .fields({ node: true, size: true })
      .exec(async (res: any) => {
        const entry = res && res[0];
        if (!entry || !entry.node) return;
        const canvas = entry.node;
        canvasNodeRef.current = canvas;
        const dpr = Taro.getWindowInfo().pixelRatio || 2;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        await renderPosterCanvas(ctx, W, H, d, (src) => loadWeappImage(canvas, src), false);
        setReady(true);
      });
  };

  const drawH5 = async (d: PosterData, isCancelled: () => boolean) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = W * 2;
      canvas.height = H * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(2, 2);
      await renderPosterCanvas(ctx, W, H, d, (src) => loadBrowserImage(src), false);
      let url = '';
      try {
        url = canvas.toDataURL('image/png');
      } catch (secErr: any) {
        console.warn('[poster] H5 跨域图片限制，降级为羊皮纸相框版重绘:', secErr?.message || secErr);
        const fallbackCanvas = document.createElement('canvas');
        fallbackCanvas.width = W * 2;
        fallbackCanvas.height = H * 2;
        const fallbackCtx = fallbackCanvas.getContext('2d');
        if (fallbackCtx) {
          fallbackCtx.scale(2, 2);
          await renderPosterCanvas(fallbackCtx, W, H, d, (src) => loadBrowserImage(src), true);
          url = fallbackCanvas.toDataURL('image/png');
        }
      }
      if (!isCancelled() && url) {
        setH5DataUrl(url);
        setReady(true);
      }
    } catch (e: any) {
      console.error('[poster] H5 海报绘制失败:', e?.message || e);
    }
  };

  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    setReady(false);
    if (isWeapp) {
      drawWeapp(data);
    } else {
      setH5DataUrl('');
      drawH5(data, () => cancelled);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const save = async () => {
    if (!isWeapp) {
      if (!h5DataUrl) {
        Taro.showToast({ title: '海报正在生成中', icon: 'none' });
        return;
      }
      downloadDataUrlPng(
        h5DataUrl,
        `${data?.trip.destination.city || data?.trip.title || '旅行'}-纪念海报.png`
      );
      Taro.showToast({ title: '已导出 PNG 海报', icon: 'success' });
      return;
    }
    if (!canvasNodeRef.current) return;
    setSaving(true);
    try {
      await saveCanvasToAlbum({ canvasNode: canvasNodeRef.current });
      Taro.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (e: any) {
      console.error('[poster] 保存海报失败:', e?.message || e);
      // 权限被拒时 canvasExport 已完成「去设置」引导，不再重复提示
      if (e?.code !== 'PERMISSION_DENIED') {
        Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在装裱回忆…</Text>
        </View>
      </View>
    );
  }

  if (!data) {
    return (
      <View className={styles.page}>
        <Empty icon='image' title='海报数据缺失' desc='请从行程详情的回顾页进入' />
      </View>
    );
  }

  const buttonLabel = !ready
    ? '海报生成中…'
    : isWeapp
      ? '保存到相册'
      : '保存海报 PNG';

  return (
    <View className={styles.page}>
      {isWeapp ? (
        <Canvas
          type='2d'
          id='poster'
          className={styles.canvas}
          style={{ width: `${W / 2}px`, height: `${H / 2}px` }}
        />
      ) : h5DataUrl ? (
        <Image
          src={h5DataUrl}
          mode='aspectFit'
          className={styles.h5PreviewImg}
          style={{ width: '343px', height: `${Math.round((343 * H) / W)}px` }}
        />
      ) : (
        <View className={styles.h5Generating}>
          <Text className={styles.loadingText}>正在绘制纪念海报…</Text>
        </View>
      )}

      <View className={styles.actions}>
        <Button type='accent' size='lg' onClick={save} loading={saving}>
          {buttonLabel}
        </Button>
      </View>
      <Text className={styles.hint}>
        海报以羊皮纸手账风格生成，含天数 / 打卡 / 照片 / 里程与精选照片
      </Text>
    </View>
  );
};

export default PosterPage;
