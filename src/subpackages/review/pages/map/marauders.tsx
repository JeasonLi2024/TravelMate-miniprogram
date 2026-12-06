import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Canvas, ScrollView, Image } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import dayjs from 'dayjs';
import { statsApi, tripApi } from '@/services/api';
import { projectPoints } from '@/utils/geo';
import { queryCanvas2dNode, saveCanvasToAlbum } from '@/utils/canvasExport';
import {
  POSTER_CANVAS_ID,
  buildPosterDays,
  calcPosterSize,
  drawFootprintPoster
} from '@/utils/footprintPoster';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import LoadingMask from '@/components/LoadingMask';
import type { Checkin, Trip } from '@/types';
import styles from './marauders.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

/** 确定性伪随机（保证每次重绘形态一致） */
const rand = (seed: number) => {
  const x = Math.sin(seed * 999.7) * 10000;
  return x - Math.floor(x);
};

/** 羊皮纸底层 */
const drawParchment = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  // 底色
  ctx.fillStyle = '#F3E9D2';
  ctx.fillRect(0, 0, w, h);
  // 纸纹噪点
  for (let i = 0; i < w * h * 0.002; i++) {
    const x = rand(i) * w;
    const y = rand(i + 1) * h;
    ctx.fillStyle = rand(i + 2) > 0.5 ? 'rgba(185,142,95,0.08)' : 'rgba(60,50,30,0.05)';
    ctx.fillRect(x, y, 2, 2);
  }
  // 四周晕影
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.72);
  vg.addColorStop(0, 'rgba(60,50,30,0)');
  vg.addColorStop(1, 'rgba(93,75,50,0.28)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
  // 双层边框
  ctx.strokeStyle = 'rgba(93,75,50,0.65)';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.lineWidth = 1;
  ctx.strokeRect(24, 24, w - 48, h - 48);
};

/** 抖动路径 */
const drawPath = (
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  upTo: number
) => {
  ctx.strokeStyle = 'rgba(93,75,50,0.75)';
  ctx.lineWidth = 2;
  for (let i = 1; i < Math.min(upTo, pts.length); i++) {
    const a = pts[i - 1];
    const b = pts[i];
    ctx.beginPath();
    const steps = 6;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const jx = (rand(i * 10 + s) - 0.5) * 6;
      const jy = (rand(i * 10 + s + 5) - 0.5) * 6;
      const x = a.x + (b.x - a.x) * t + jx;
      const y = a.y + (b.y - a.y) * t + jy;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
};

/** 脚印 */
const drawFootprints = (
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  upTo: number
) => {
  ctx.fillStyle = 'rgba(93,75,50,0.55)';
  for (let i = 1; i < Math.min(upTo, pts.length); i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segs = 3;
    for (let s = 1; s <= segs; s++) {
      const t = s / (segs + 1);
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const side = s % 2 === 0 ? 1 : -1;
      // 左右脚交错椭圆
      const px = x + Math.cos(angle + Math.PI / 2) * 7 * side;
      const py = y + Math.sin(angle + Math.PI / 2) * 7 * side;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.5, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
};

/** 点位与标签 */
const drawPoints = (
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  data: Checkin[],
  upTo: number,
  w: number
) => {
  ctx.font = '13px "Times New Roman", "Songti SC", "SimSun", serif';
  for (let i = 0; i < Math.min(upTo, pts.length); i++) {
    const p = pts[i];
    const c = data[i];
    // 圆点
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#B98E5F';
    ctx.fill();
    ctx.strokeStyle = '#5D4B32';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // 标签（交替上/下，防止出框）
    const time = dayjs(c.checkedAt).format('HH:mm');
    const label = `${c.poiName} ${time}`;
    const above = i % 2 === 0;
    const labelY = above ? p.y - 14 : p.y + 22;
    ctx.fillStyle = 'rgba(93,75,50,0.9)';
    ctx.textAlign = p.x > w - 90 ? 'right' : p.x < 90 ? 'left' : 'center';
    ctx.fillText(label, p.x, labelY);
  }
};

/** 指南针 */
const drawCompass = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  const cx = w - 64;
  const cy = h - 64;
  const r = 30;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(243,233,210,0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(93,75,50,0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // 北针
  ctx.beginPath();
  ctx.moveTo(cx, cy - r + 8);
  ctx.lineTo(cx - 6, cy + 6);
  ctx.lineTo(cx + 6, cy + 6);
  ctx.closePath();
  ctx.fillStyle = '#B98E5F';
  ctx.fill();
  ctx.font = '10px "Times New Roman", "Songti SC", "SimSun", serif';
  ctx.fillStyle = '#5D4B32';
  ctx.textAlign = 'center';
  ctx.fillText('N', cx, cy - r - 4);
};

const MaraudersPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';

  const canvasRef = useRef<any>(null);
  /** 回放画布是否已初始化（关闭长图后画布会重挂载，需要重新初始化） */
  const canvasReadyRef = useRef(false);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const pointsRef = useRef<{ x: number; y: number }[]>([]);
  const rafRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const lastTsRef = useRef(0);
  const visibleRef = useRef(1);

  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [visibleCount, setVisibleCount] = useState(1);
  /** 足迹长图数据（T16 / R5 §5.8）：trip 获取失败只影响长图入口，不阻断回放 */
  const [trip, setTrip] = useState<Trip | null>(null);
  const [posterOpen, setPosterOpen] = useState(false);
  const [posterStage, setPosterStage] = useState<'idle' | 'draw' | 'save'>('idle');
  /** 导出的长图临时路径（浮层预览用静态图，避免活 canvas 压住按钮） */
  const [posterImage, setPosterImage] = useState('');
  const posterNodeRef = useRef<any>(null);

  /**
   * 回放状态最新值走 ref（spec P1 / P2）：SelectorQuery 回调与 rAF 回调可能晚于
   * state 提交触发，闭包里读 state 会拿到挂载轮旧值——checkins 为空导致 drawPoints
   * 越界（checkedAt TypeError）、loop 捕获旧 playing 导致暂停不生效。
   */
  const checkinsRef = useRef<Checkin[]>([]);
  const playingRef = useRef(false);
  const speedRef = useRef<1 | 2>(1);
  playingRef.current = playing;
  speedRef.current = speed;

  /** 逐日回放：按自然日分组，左右按钮切换 Day */
  const dayStarts = React.useMemo(() => {
    const days: { label: string; start: number }[] = [];
    checkins.forEach((c, i) => {
      const label = dayjs(c.checkedAt).format('M.D');
      if (days.length === 0 || days[days.length - 1].label !== label) {
        days.push({ label, start: i });
      }
    });
    return days;
  }, [checkins]);
  const currentDay = React.useMemo(() => {
    let idx = 0;
    dayStarts.forEach((d, i) => {
      if (visibleCount > d.start) idx = i;
    });
    return idx;
  }, [dayStarts, visibleCount]);

  const goDay = (delta: number) => {
    if (dayStarts.length === 0) return;
    const target = Math.max(0, Math.min(dayStarts.length - 1, currentDay + delta));
    const start = dayStarts[target].start;
    setPlaying(false);
    visibleRef.current = start + 1;
    setVisibleCount(start + 1);
    elapsedRef.current = 0;
    lastTsRef.current = 0;
    render();
  };

  /** 整帧重绘：只读 ref 与模块级绘制函数，引用稳定（空依赖 useCallback） */
  const render = React.useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    drawParchment(ctx, w, h);
    const pts = pointsRef.current;
    if (pts.length >= 2) {
      drawPath(ctx, pts, visibleRef.current);
      drawFootprints(ctx, pts, visibleRef.current);
    }
    drawPoints(ctx, pts, checkinsRef.current, visibleRef.current, w);
    drawCompass(ctx, w, h);
  }, []);

  /** 驱动回放：loop 内 playing / speed 读 ref（不捕获旧闭包值）；暂停由下方 effect 取消 rAF */
  const startRaf = React.useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const loop = (ts: number) => {
      if (lastTsRef.current === 0) lastTsRef.current = ts;
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      if (playingRef.current) {
        elapsedRef.current += dt * speedRef.current;
        const target = Math.min(
          pointsRef.current.length,
          1 + Math.floor(elapsedRef.current * 2.5)
        );
        if (target !== visibleRef.current) {
          visibleRef.current = target;
          setVisibleCount(target);
          render();
        }
        if (visibleRef.current >= pointsRef.current.length) {
          setPlaying(false);
          rafRef.current = null;
          return;
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [render]);

  /**
   * 初始化回放画布（首次加载 / 关闭长图后重新挂载复用）。
   * 长图浮层打开时回放 canvas 会卸载（同层 canvas 压住浮层，AGENTS 1.9），
   * 关闭后重挂载，这里沿用当前回放进度重绘。
   */
  const initCanvas = React.useCallback(() => {
    Taro.createSelectorQuery()
      .select('#marauders')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0]) return;
        const canvas = res[0].node;
        const dpr = (Taro.getWindowInfo().pixelRatio as number) || 2;
        // 高度为 100% 时尺寸查询可能返回 0，兜底用窗口尺寸
        const info = Taro.getWindowInfo();
        const vw = res[0].width || info.windowWidth;
        const vh = res[0].height || info.windowHeight;
        canvas.width = vw * dpr;
        canvas.height = vh * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        ctxRef.current = ctx;
        canvasRef.current = canvas;
        sizeRef.current = { w: vw, h: vh };

        // 投影点位（projectPoints 返回 0-1 归一化坐标，需换算到画布像素）
        // list 走 ref：SelectorQuery 回调可能晚于 state 提交，且重挂载时沿用它
        const list = checkinsRef.current;
        const pad = 56;
        const w = vw;
        const h = vh;
        if (list.length >= 2) {
          const { projected } = projectPoints(
            list.map((c) => ({ lat: c.lat, lng: c.lng })),
            0.12
          );
          pointsRef.current = projected.map((p) => ({
            x: p.x * (w - pad * 2) + pad,
            y: p.y * (h - pad * 2) + pad
          }));
        } else {
          pointsRef.current = list.map((_, i) => ({
            x: w / 2 + (i - list.length / 2) * 40,
            y: h / 2
          }));
        }
        // 首次加载 visibleRef=1；关闭长图后重挂载保持当前进度（不超过点位总数）
        const max = Math.max(1, pointsRef.current.length);
        visibleRef.current = Math.min(Math.max(1, visibleRef.current), max);
        canvasReadyRef.current = true;
        render();
      });
  }, [render]);

  useEffect(() => {
    (async () => {
      try {
        // 足迹长图数据（T16 / R5 §5.8）：与打卡统计并行获取，失败静默（仅长图入口不可用）
        tripApi
          .getTrip(tripId)
          .then(setTrip)
          .catch(() => undefined);
        const stats = await statsApi.getTripStats(tripId);
        const list = (stats.checkins || [])
          .filter((c) => c.lat && c.lng)
          .sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1))
          // >50 取每 POI 首个
          .filter((c, i, arr) => arr.findIndex((x) => x.poiName === c.poiName) === i)
          .slice(0, 50);
        // SelectorQuery 回调可能在 state 提交前触发：先同步写 ref 再进 state，
        // 保证首帧 drawPoints 拿到的与 pointsRef 是同一份 list（spec P1）
        checkinsRef.current = list;
        setCheckins(list);
        initCanvas();
      } catch (e: any) {
        console.error('[marauders] 加载打卡数据失败:', e?.message || String(e));
        Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
      }
    })();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [tripId, initCanvas]);

  // 关闭长图后回放画布重挂载：重新初始化（画布在长图打开期间被卸载）
  useEffect(() => {
    if (posterOpen || !canvasReadyRef.current) return;
    const timer = setTimeout(() => initCanvas(), 60);
    return () => clearTimeout(timer);
  }, [posterOpen, initCanvas]);

  // playing/speed 变化驱动 rAF；暂停时取消循环并清时间戳（loop 内读 ref，不受闭包影响）
  useEffect(() => {
    if (playing) {
      startRaf();
    } else {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTsRef.current = 0;
    }
  }, [playing, speed, startRaf]);

  const togglePlay = () => {
    if (visibleRef.current >= pointsRef.current.length) {
      // 重播
      visibleRef.current = 1;
      setVisibleCount(1);
      elapsedRef.current = 0;
      lastTsRef.current = 0;
    }
    setPlaying((p) => !p);
  };

  /** 足迹长图（T16 / R5 §5.8）：与行程地图共用纯绘制逻辑 */
  const posterDays = React.useMemo(() => buildPosterDays(trip?.itineraries || []), [trip]);
  const posterSize = React.useMemo(() => calcPosterSize(posterDays), [posterDays]);

  /** 打开浮层后绘制（节点查询 + dpr 缩放，模式对齐行程地图海报） */
  useEffect(() => {
    if (!posterOpen) return;
    let cancelled = false;
    setPosterStage('draw');
    (async () => {
      try {
        const canvas = await queryCanvas2dNode(`#${POSTER_CANVAS_ID}`);
        if (!canvas) throw new Error('canvas 节点不存在');
        posterNodeRef.current = canvas;
        const dpr = Taro.getWindowInfo().pixelRatio || 2;
        canvas.width = posterSize.W * dpr;
        canvas.height = posterSize.H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        if (trip) drawFootprintPoster(ctx, posterSize.W, posterSize.H, trip, posterDays);
        // 预览用导出的静态图：活 canvas 在同层渲染下会溢出容器并压住操作按钮（AGENTS 1.9）
        const exported = await Taro.canvasToTempFilePath({ canvas, fileType: 'png' });
        if (!cancelled) {
          setPosterImage(exported.tempFilePath);
          setPosterStage('idle');
        }
      } catch (e: any) {
        console.error('[marauders] 足迹长图绘制失败:', e?.message || e);
        if (!cancelled) {
          setPosterOpen(false);
          setPosterStage('idle');
          Taro.showToast({ title: '长图生成失败', icon: 'none' });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [posterOpen, posterSize, posterDays, trip]);

  const onSavePoster = async () => {
    if (!posterNodeRef.current) return;
    setPosterStage('save');
    try {
      await saveCanvasToAlbum({ canvasNode: posterNodeRef.current });
      Taro.showToast({ title: '已保存到相册', icon: 'success' });
      setPosterOpen(false);
    } catch (e: any) {
      console.error('[marauders] 保存足迹长图失败:', e?.message || e);
      // 权限被拒时 canvasExport 已完成「去设置」引导，不再重复提示
      if (e?.code !== 'PERMISSION_DENIED') {
        Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
      }
    } finally {
      setPosterStage('idle');
    }
  };

  /** 播放完毕（且至少 2 个打卡）才浮出长图入口（04 §5.3 / 05 §7.4）；H5 端不提供导出 */
  const posterReady =
    isWeapp && !playing && !!trip && checkins.length >= 2 && visibleCount >= checkins.length;

  return (
    <View className={styles.page}>
      {/* 长图打开期间卸载回放画布与底部控件：同层 canvas 会压住浮层（AGENTS 1.9） */}
      {!posterOpen && <Canvas type='2d' id='marauders' className={styles.canvas} />}
      {/* 底部固定行（普通文档流静态占位，AGENTS 1.9：canvas 会压住 fixed/absolute 同级浮层）：
          播放完毕显示长图入口；打卡不足 2 个显示提示；其余为空 */}
      {!posterOpen && (
        <View className={styles.entryRow}>
          {checkins.length < 2 ? (
            <View className={styles.hintCard}>
              <Text className={styles.hintText}>
                打卡点位不足 2 个，先去多打几处卡吧
              </Text>
            </View>
          ) : posterReady ? (
            <View className={styles.posterEntry} onClick={() => setPosterOpen(true)}>
              <Icon name='image' size={26} color='#2E4B3F' />
              <Text className={styles.posterEntryText}>生成足迹长图</Text>
            </View>
          ) : null}
        </View>
      )}
      {!posterOpen && (
        <View className={styles.controls}>
          <View className={styles.ctrlBtn} onClick={togglePlay}>
            {playing ? (
              <Icon name='pause' size={30} color='#F3E9D2' />
            ) : visibleCount >= checkins.length && checkins.length >= 2 ? (
              <Icon name='refresh' size={30} color='#F3E9D2' />
            ) : (
              <Icon name='play' size={30} color='#F3E9D2' />
            )}
          </View>
          {dayStarts.length > 1 && (
            <View className={styles.ctrlBtn} onClick={() => goDay(-1)}>
              <Icon name='chevron-left' size={28} color='#F3E9D2' />
            </View>
          )}
          {dayStarts.length > 1 && (
            <View className={styles.ctrlBtn} onClick={() => goDay(1)}>
              <Text className={styles.ctrlText}>
                Day {currentDay + 1}/{dayStarts.length}
              </Text>
              <Icon name='chevron-right' size={26} color='#F3E9D2' />
            </View>
          )}
          <View
            className={`${styles.ctrlBtn} ${speed === 1 ? styles.ctrlActive : ''}`}
            onClick={() => setSpeed(1)}
          >
            <Text className={styles.ctrlText}>1x</Text>
          </View>
          <View
            className={`${styles.ctrlBtn} ${speed === 2 ? styles.ctrlActive : ''}`}
            onClick={() => setSpeed(2)}
          >
            <Text className={styles.ctrlText}>2x</Text>
          </View>
        </View>
      )}

      {/* 足迹长图（普通流整页，替代 fixed 浮层：回放 canvas 已卸载，长图页内 canvas 也仅离屏绘制） */}
      {posterOpen && (
        <View className={styles.posterPage}>
          <View className={styles.posterPanel}>
            <View className={styles.posterHead}>
              <View className={styles.posterTitleRow}>
                <Icon name='image' size={30} color='#2E4B3F' />
                <Text className={styles.posterTitle}>足迹长图</Text>
              </View>
              <View className={styles.posterClose} onClick={() => setPosterOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <ScrollView scrollY className={styles.posterScroll}>
              {posterImage ? (
                <Image src={posterImage} mode='widthFix' className={styles.posterImage} />
              ) : (
                <View className={styles.posterLoading}>
                  <Text className={styles.posterLoadingText}>长图生成中…</Text>
                </View>
              )}
            </ScrollView>
            {/* 离屏 canvas：仅用于绘制与导出，不参与布局（活 canvas 会压住 actions，AGENTS 1.9） */}
            <Canvas
              type='2d'
              id={POSTER_CANVAS_ID}
              className={styles.posterCanvasHidden}
              style={{ width: `${posterSize.W}px`, height: `${posterSize.H}px` }}
            />
            <View className={styles.posterActions}>
              <Button
                type='primary'
                size='md'
                block
                loading={posterStage === 'save'}
                onClick={onSavePoster}
              >
                保存到相册
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* 长图绘制过程提示（渲染在最后，保证盖过 poster 浮层） */}
      <LoadingMask
        visible={posterStage === 'draw'}
        title='足迹长图生成中'
        stages={['正在整理逐日行程…', '正在铺开羊皮纸…', '正在写下每个点位…']}
      />
    </View>
  );
};

export default MaraudersPage;
