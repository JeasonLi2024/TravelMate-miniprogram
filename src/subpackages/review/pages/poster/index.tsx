import React, { useEffect, useState, useRef } from 'react';
import { View, Text, Canvas } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import { tripApi, statsApi } from '@/services/api';
import { saveCanvasToAlbum } from '@/utils/canvasExport';
import type { Trip, TripStats } from '@/types';
import styles from './index.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

// 画布逻辑尺寸（px）
const W = 750;
const H = 1260;

const COLORS = {
  bg: '#F3E9D2',
  primary: '#2E4B3F',
  accent: '#B98E5F',
  text: '#5A4A2F',
  sub: '#8B857A',
  white: '#FFFDF7'
};

interface PosterData {
  trip: Trip;
  stats: TripStats;
  photos: string[];
}

const PosterPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';

  const [data, setData] = useState<PosterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const canvasNodeRef = useRef<any>(null);

  /** 挑选照片：照片数最多的行程项优先，最多 4 张 */
  const pickPhotos = (stats: TripStats): string[] => {
    const ranked = [...(stats.checkins || [])]
      .filter((c) => (c.photoUrls || []).length > 0)
      .sort((a, b) => (b.photoUrls || []).length - (a.photoUrls || []).length);
    const urls: string[] = [];
    ranked.forEach((c) => {
      if (urls.length >= 4) return;
      (c.photoUrls || []).forEach((u) => {
        if (urls.length < 4 && !urls.includes(u)) urls.push(u);
      });
    });
    // 兜底：没有真实照片时使用 picsum 封面
    return urls;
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
      const raw = pickPhotos(stats);
      const photos = await resolveUrls(raw);
      setData({ trip, stats, photos });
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
  const roundRect = (
    ctx: any,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  const loadImage = (canvas: any, src: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  const draw = async (d: PosterData) => {
    const query = Taro.createSelectorQuery();
    query
      .select('#poster')
      .fields({ node: true, size: true })
      .exec(async (res: any) => {
        const entry = res && res[0];
        if (!entry || !entry.node) return;
        const canvas = entry.node;
        canvasNodeRef.current = canvas;
        const dpr = (Taro.getWindowInfo().pixelRatio) || 2;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        // 背景
        ctx.fillStyle = COLORS.bg;
        ctx.fillRect(0, 0, W, H);

        // 双线装饰边框
        ctx.strokeStyle = COLORS.accent;
        ctx.lineWidth = 3;
        roundRect(ctx, 28, 28, W - 56, H - 56, 24);
        ctx.stroke();
        ctx.lineWidth = 1;
        roundRect(ctx, 40, 40, W - 80, H - 80, 18);
        ctx.stroke();

        // 封面大字（城市）
        ctx.fillStyle = COLORS.primary;
        ctx.textAlign = 'center';
        ctx.font = 'bold 92px "Times New Roman", "Songti SC", "SimSun", serif';
        ctx.fillText(d.trip.destination.city, W / 2, 176);

        // 标题与日期
        ctx.fillStyle = COLORS.text;
        ctx.font = '30px "PingFang SC", sans-serif';
        ctx.fillText(d.trip.title, W / 2, 236);
        ctx.fillStyle = COLORS.sub;
        ctx.font = '24px "PingFang SC", sans-serif';
        ctx.fillText(
          `${d.trip.startDate}  —  ${d.trip.endDate}`,
          W / 2,
          282
        );

        // 四格统计
        const statsCells: { num: string; label: string }[] = [
          { num: `${d.stats.days}`, label: '天' },
          { num: `${d.stats.checkinCount}`, label: '打卡' },
          { num: `${d.stats.photoCount}`, label: '照片' },
          { num: `${d.stats.mileageKm}`, label: 'km 里程' }
        ];
        const cellW = (W - 120) / 4;
        statsCells.forEach((c, i) => {
          const cx = 60 + cellW * i + cellW / 2;
          ctx.fillStyle = COLORS.accent;
          ctx.font = 'bold 52px "Times New Roman", "Songti SC", "SimSun", serif';
          ctx.fillText(c.num, cx, 372);
          ctx.fillStyle = COLORS.sub;
          ctx.font = '22px "PingFang SC", sans-serif';
          ctx.fillText(c.label, cx, 408);
          if (i < 3) {
            ctx.strokeStyle = 'rgba(185,142,95,0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(60 + cellW * (i + 1), 344);
            ctx.lineTo(60 + cellW * (i + 1), 404);
            ctx.stroke();
          }
        });

        // 分隔线
        ctx.strokeStyle = 'rgba(185,142,95,0.5)';
        ctx.beginPath();
        ctx.moveTo(120, 448);
        ctx.lineTo(W - 120, 448);
        ctx.stroke();

        // 照片网格（最多 2×2）
        const gridTop = 486;
        const gap = 14;
        const photoW = (W - 60 * 2 - gap) / 2;
        const photoH = photoW;
        const photos = d.photos.slice(0, 4);
        for (let i = 0; i < photos.length; i++) {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const x = 60 + col * (photoW + gap);
          const y = gridTop + row * (photoH + gap);
          try {
            const img = await loadImage(canvas, photos[i]);
            ctx.save();
            roundRect(ctx, x, y, photoW, photoH, 12);
            ctx.clip();
            ctx.fillStyle = COLORS.white;
            ctx.fillRect(x, y, photoW, photoH);
            // cover 裁剪
            const scale = Math.max(photoW / img.width, photoH / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.drawImage(
              img,
              x + (photoW - dw) / 2,
              y + (photoH - dh) / 2,
              dw,
              dh
            );
            ctx.restore();
          } catch {
            // 图片加载失败则画占位底
            ctx.fillStyle = '#E8D9BC';
            roundRect(ctx, x, y, photoW, photoH, 12);
            ctx.fill();
          }
        }
        if (photos.length === 0) {
          ctx.fillStyle = '#E8D9BC';
          roundRect(ctx, 60, gridTop, W - 120, photoH * 2 + gap, 12);
          ctx.fill();
          ctx.fillStyle = COLORS.sub;
          ctx.font = '26px "PingFang SC", sans-serif';
          ctx.fillText('这一次，把回忆留在心里', W / 2, gridTop + photoH);
        }

        // 结语
        const afterGrid = gridTop + photoH * 2 + gap;
        ctx.fillStyle = COLORS.text;
        ctx.font = '30px "PingFang SC", sans-serif';
        ctx.fillText(
          `「${d.trip.destination.city}，我们下次再见」`,
          W / 2,
          afterGrid + 70
        );
        ctx.fillStyle = COLORS.sub;
        ctx.font = '22px "PingFang SC", sans-serif';
        ctx.fillText('— 出行搭子 · 和搭子们把日子过成旅途 —', W / 2, afterGrid + 120);

        setReady(true);
      });
  };

  useEffect(() => {
    if (data && isWeapp) draw(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const save = async () => {
    if (!isWeapp) {
      Taro.showToast({ title: '请在微信小程序端保存海报', icon: 'none' });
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

  const { trip, stats } = data;

  return (
    <View className={styles.page}>
      {isWeapp ? (
        <Canvas
          type='2d'
          id='poster'
          className={styles.canvas}
          style={{ width: `${W / 2}px`, height: `${H / 2}px` }}
        />
      ) : (
        /* H5 预览：DOM 近似呈现 */
        <View className={styles.h5Poster}>
          <Text className={styles.h5City}>{trip.destination.city}</Text>
          <Text className={styles.h5Title}>{trip.title}</Text>
          <Text className={styles.h5Date}>
            {trip.startDate} — {trip.endDate}
          </Text>
          <View className={styles.h5Stats}>
            {[
              { n: stats.days, l: '天' },
              { n: stats.checkinCount, l: '打卡' },
              { n: stats.photoCount, l: '照片' },
              { n: stats.mileageKm, l: 'km 里程' }
            ].map((c, i) => (
              <View key={i} className={styles.h5StatCell}>
                <Text className={styles.h5StatNum}>{c.n}</Text>
                <Text className={styles.h5StatLabel}>{c.l}</Text>
              </View>
            ))}
          </View>
          <View className={styles.h5PhotoGrid}>
            {data.photos.slice(0, 4).map((u, i) => (
              <View
                key={i}
                className={styles.h5Photo}
                style={{ backgroundImage: `url(${u})` }}
              />
            ))}
          </View>
          <Text className={styles.h5Quote}>
            「{trip.destination.city}，我们下次再见」
          </Text>
          <Text className={styles.h5Foot}>— 出行搭子 · 和搭子们把日子过成旅途 —</Text>
        </View>
      )}

      <View className={styles.actions}>
        <Button type='accent' size='lg' onClick={save} loading={saving}>
          {ready || !isWeapp ? '保存到相册' : '海报生成中…'}
        </Button>
      </View>
      <Text className={styles.hint}>
        海报以羊皮纸手账风格生成，含天数 / 打卡 / 照片 / 里程与精选照片
      </Text>
    </View>
  );
};

export default PosterPage;
