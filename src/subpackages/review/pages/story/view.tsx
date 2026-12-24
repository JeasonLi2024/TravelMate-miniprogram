import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Image, Canvas, ScrollView } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import Button from '@/components/Button';
import LoadingMask from '@/components/LoadingMask';
import Empty from '@/components/Empty';
import Icon from '@/components/Icon';
import { aiApi, storyApi, tripApi } from '@/services/api';
import {
  saveCanvasToAlbum,
  downloadDataUrlPng,
  queryCanvas2dNode,
  wrapCanvasText,
  roundRectPath
} from '@/utils/canvasExport';
import { useUserStore } from '@/stores/user';
import type { Story, Trip } from '@/types';
import styles from './view.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

/** 故行长图 canvas id（页面级唯一） */
const POSTER_CANVAS_ID = 'storyPoster';

/** 故行长图配色（canvas 无法引用 SCSS 变量，写与令牌同值的字面量，AGENTS 1.2 例外） */
const POSTER_COLORS = {
  bg: '#F3E9D2', // $color-bg-parchment
  primary: '#2E4B3F', // $color-primary
  accent: '#B98E5F', // $color-accent
  text: '#33302B', // $color-text-primary
  body: '#5D4B32', // 与故事正文 contentText 同值
  sub: '#8B857A' // $color-text-secondary
};

interface PosterChapter {
  dayIndex: number;
  date: string;
  title: string;
  content: string;
  photos: number;
}

/** 故行长图（v1 纯文字版）：羊皮纸底 + 双线边框 + 逐章标题与正文 + 照片数占位行（T16） */
function drawStoryPoster(
  ctx: any,
  W: number,
  H: number,
  trip: Trip | null,
  chapters: PosterChapter[]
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
  ctx.fillText('旅 行 故 事', W / 2, 116);

  const titleLine =
    wrapCanvasText(ctx, trip?.title || '旅行故事', W - 180, 1)[0] || '旅行故事';
  ctx.fillStyle = POSTER_COLORS.primary;
  ctx.font = 'bold 56px "Times New Roman", "Songti SC", "SimSun", serif';
  ctx.fillText(titleLine, W / 2, 190);

  ctx.fillStyle = POSTER_COLORS.sub;
  ctx.font = '26px "PingFang SC", sans-serif';
  ctx.fillText(
    [
      trip?.destination?.city,
      `${chapters.length} 个章节`,
      trip?.startDate
        ? `${trip.startDate}${trip.endDate && trip.endDate !== trip.startDate ? ` 至 ${trip.endDate}` : ''}`
        : ''
    ]
      .filter(Boolean)
      .join(' · '),
    W / 2,
    238
  );

  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(110, 282);
  ctx.lineTo(W - 110, 282);
  ctx.stroke();

  let y = 326;
  ctx.textAlign = 'left';
  chapters.forEach((ch) => {
    ctx.fillStyle = POSTER_COLORS.accent;
    ctx.beginPath();
    ctx.arc(84, y - 10, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = POSTER_COLORS.primary;
    ctx.font = 'bold 28px "Times New Roman", "Songti SC", "SimSun", serif';
    ctx.fillText(`第 ${ch.dayIndex} 日${ch.date ? ` · ${ch.date}` : ''}`, 104, y);
    y += 42;

    ctx.font = 'bold 30px "Times New Roman", "Songti SC", "SimSun", serif';
    ctx.fillText(
      wrapCanvasText(ctx, ch.title || '旅途中', W - 168, 1)[0] || '旅途中',
      84,
      y
    );
    y += 44;

    ctx.fillStyle = POSTER_COLORS.body;
    ctx.font = '26px "PingFang SC", sans-serif';
    const lines = wrapCanvasText(ctx, ch.content, W - 168, 6);
    lines.forEach((l) => {
      ctx.fillText(l, 84, y);
      y += 42;
    });

    ctx.fillStyle = POSTER_COLORS.sub;
    ctx.font = '22px "PingFang SC", sans-serif';
    ctx.fillText(`本章收录 ${ch.photos} 张照片`, 84, y);
    y += 34;

    y += 26;
  });

  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.beginPath();
  ctx.moveTo(110, y + 6);
  ctx.lineTo(W - 110, y + 6);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = POSTER_COLORS.sub;
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText('— 轻行搭子 · 故行长图 —', W / 2, y + 58);
}

const StoryViewPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [story, setStory] = useState<Story | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const load = async (silent = false) => {
    try {
      const [t, s] = await Promise.all([
        tripApi.getTrip(tripId),
        storyApi.getStory(tripId)
      ]);
      setTrip(t);
      setStory(s);
    } catch (e: any) {
      if (!silent) Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useDidShow(() => {
    if (!loading) load(true);
  });

  const generate = async () => {
    setGenerating(true);
    try {
      const s = await aiApi.story(tripId);
      setStory(s);
      Taro.showToast({ title: '故事已生成', icon: 'success' });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '生成失败', icon: 'none' });
    } finally {
      setGenerating(false);
    }
  };

  const regenerate = () => {
    Taro.showModal({
      title: '重新生成故事',
      content: '将以最新打卡记录覆盖现有故事',
      confirmColor: '#2E4B3F',
      success: (res) => {
        if (res.confirm) generate();
      }
    });
  };

  /** T16 故行长图（v1 纯文字：标题 + 逐章标题/正文 + 照片数占位行；照片不入画，避免远程图域名校验问题） */
  const posterChapters = useMemo<PosterChapter[]>(() => {
    if (!story) return [];
    return story.chapters.slice(0, 10).map((ch) => ({
      dayIndex: ch.dayIndex,
      date: ch.date || '',
      title: ch.title || '',
      content: ch.content || '',
      photos: ch.photoUrls?.length || 0
    }));
  }, [story]);

  const posterSize = useMemo(() => {
    // 高度按章节数与正文行数估算（上限 6 行/章，画布上限 3800px；绘制时页脚按实际 y 落位）
    const blocks = posterChapters.reduce((sum, ch) => {
      const lines = Math.min(6, Math.max(1, Math.ceil(ch.content.length / 20)));
      return sum + 42 + 44 + lines * 42 + 34 + 26;
    }, 0);
    const H = Math.min(3800, Math.max(1200, 326 + blocks + 170));
    return { W: 750, H };
  }, [posterChapters]);

  const posterDisplay = useMemo(
    () => ({ w: 260, h: Math.max(320, Math.round((260 * posterSize.H) / posterSize.W)) }),
    [posterSize]
  );

  const [posterOpen, setPosterOpen] = useState(false);
  const [posterStage, setPosterStage] = useState<'idle' | 'draw' | 'save'>('idle');
  const [h5PosterUrl, setH5PosterUrl] = useState('');
  const posterNodeRef = useRef<any>(null);

  const openStoryPoster = () => {
    if (posterChapters.length === 0) {
      Taro.showToast({ title: '暂无故事章节', icon: 'none' });
      return;
    }
    setH5PosterUrl('');
    setPosterStage('draw');
    setPosterOpen(true);
  };

  useEffect(() => {
    if (!posterOpen || posterChapters.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        if (!isWeapp) {
          const canvas = document.createElement('canvas');
          canvas.width = posterSize.W * 2;
          canvas.height = posterSize.H * 2;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas context 不可用');
          ctx.scale(2, 2);
          drawStoryPoster(ctx, posterSize.W, posterSize.H, trip, posterChapters);
          const url = canvas.toDataURL('image/png');
          if (!cancelled) {
            setH5PosterUrl(url);
            setPosterStage('idle');
          }
          return;
        }
        const canvas = await queryCanvas2dNode(`#${POSTER_CANVAS_ID}`);
        if (!canvas) throw new Error('canvas 节点不存在');
        posterNodeRef.current = canvas;
        const dpr = Taro.getWindowInfo().pixelRatio || 2;
        canvas.width = posterSize.W * dpr;
        canvas.height = posterSize.H * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        drawStoryPoster(ctx, posterSize.W, posterSize.H, trip, posterChapters);
        if (!cancelled) setPosterStage('idle');
      } catch (e: any) {
        console.error('[story] 故行长图绘制失败:', e?.message || e);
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
  }, [posterOpen, posterSize, posterChapters, trip]);

  const onSaveStoryPoster = async () => {
    if (!isWeapp) {
      if (!h5PosterUrl) {
        Taro.showToast({ title: '长图生成中', icon: 'none' });
        return;
      }
      downloadDataUrlPng(
        h5PosterUrl,
        `${trip?.destination?.city || trip?.title || '旅行'}-故行长图.png`
      );
      Taro.showToast({ title: '已导出故行长图 PNG', icon: 'success' });
      setPosterOpen(false);
      return;
    }
    if (!posterNodeRef.current) return;
    setPosterStage('save');
    try {
      await saveCanvasToAlbum({ canvasNode: posterNodeRef.current });
      Taro.showToast({ title: '已保存到相册', icon: 'success' });
      setPosterOpen(false);
    } catch (e: any) {
      console.error('[story] 保存故行长图失败:', e?.message || e);
      // 权限被拒时 canvasExport 已完成「去设置」引导，不再重复提示
      if (e?.code !== 'PERMISSION_DENIED') {
        Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
      }
    } finally {
      setPosterStage('idle');
    }
  };

  const onShareStory = async () => {
    if (!story) return;
    const title = trip?.title || '旅行故事';
    const city = trip?.destination?.city || '';
    const daysCount = story.chapters.length;
    const chapterLines = story.chapters
      .slice(0, 5)
      .map((ch) => `第${ch.dayIndex}日 · ${ch.title || '旅途中'}`)
      .join('\n');
    const leadRaw = (story.chapters[0]?.content || '').replace(/\s+/g, ' ').trim();
    const lead = leadRaw.length > 80 ? `${leadRaw.slice(0, 80)}…` : leadRaw;
    const summary = [
      `《${title}》${city ? ` · ${city}` : ''}（共 ${daysCount} 天）`,
      chapterLines,
      lead ? `导语：${lead}` : '',
      '— 来自「轻行搭子」旅行故事'
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      await Taro.setClipboardData({ data: summary });
      Taro.showToast({ title: '已复制故事摘要，可粘贴分享给搭子', icon: 'none' });
    } catch (e: any) {
      console.error('[story] 复制故事摘要失败:', e?.message || e);
      Taro.showToast({ title: '复制失败，请重试', icon: 'none' });
    }
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在翻开故事…</Text>
        </View>
      </View>
    );
  }

  return (
    <View className={styles.page}>
      {generating && (
        <LoadingMask
          visible
          title='故事撰写中'
          stages={['正在翻阅打卡相册…', '正在回忆那天的心情…', '正在写下第一行…']}
        />
      )}

      {!story ? (
        <Empty
          icon='book'
          title='还没有故事'
          desc='按打卡记录生成一本按天分章的旅行手账'
          actionText='生成照片故事'
          onAction={generate}
        />
      ) : (
        <View>
          {/* 封面区 */}
          <View className={styles.cover}>
            <Text className={styles.coverTitle}>{trip?.title || '旅行故事'}</Text>
            <Text className={styles.coverMeta}>
              {trip?.destination.city} · {story.chapters.length} 个章节
            </Text>
          </View>

          {/* 章节（粘性章节头） */}
          {story.chapters.map((ch) => (
            <View key={ch.dayIndex} className={styles.chapter}>
              <View className={styles.chapterHead}>
                <Text className={styles.chapterDay}>第 {ch.dayIndex} 日</Text>
                <Text className={styles.chapterDate}>{ch.date}</Text>
                <Text className={styles.chapterTitle}>{ch.title}</Text>
              </View>
              <View className={styles.photoBlock}>
                {ch.photoUrls.length > 0 && (
                  <Image
                    className={styles.photoMain}
                    src={ch.photoUrls[0]}
                    mode='aspectFill'
                    onClick={() =>
                      Taro.previewImage({ current: ch.photoUrls[0], urls: ch.photoUrls })
                    }
                  />
                )}
                {ch.photoUrls.length > 1 && (
                  <View className={styles.photoSubGrid}>
                    {ch.photoUrls.slice(1, 4).map((u, i) => (
                      <Image
                        key={i}
                        className={styles.photoSub}
                        src={u}
                        mode='aspectFill'
                        onClick={() =>
                          Taro.previewImage({ current: u, urls: ch.photoUrls })
                        }
                      />
                    ))}
                  </View>
                )}
              </View>
              <View className={styles.contentCard}>
                <Text className={styles.contentText}>{ch.content}</Text>
                <View className={styles.metaRow}>
                  <Icon name='pin' size={24} color='#B98E5F' />
                  <Text className={styles.metaText}>
                    {ch.locationNames.join(' · ') || '旅途中'}
                  </Text>
                </View>
              </View>
            </View>
          ))}

          {/* 尾页 */}
          <View className={styles.ending}>
            <Image
              className={styles.endingAvatar}
              src={user?.avatarUrl || ''}
              mode='aspectFill'
            />
            <Text className={styles.endingText}>
              {story.chapters.length} 天 · {story.chapters.reduce((s, c) => s + c.photoUrls.length, 0)} 张照片
            </Text>
            <Text className={styles.endingQuote}>「{trip?.destination.city}，我们下次再见」</Text>
            <View className={styles.endingBtns}>
              <Button type='secondary' size='md' onClick={openStoryPoster}>
                生成长图
              </Button>
              <Button type='secondary' size='md' onClick={onShareStory}>
                分享故事
              </Button>
              <Button type='accent' size='md' onClick={regenerate}>
                重新生成
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* T16 故行长图：浮层预览 + 保存（canvas 之后才是正常文档流操作区，AGENTS 1.9） */}
      {posterOpen && (
        <View className={styles.posterMask}>
          <View className={styles.posterPanel}>
            <View className={styles.posterHead}>
              <View className={styles.posterTitleRow}>
                <Icon name='book' size={30} color='#2E4B3F' />
                <Text className={styles.posterTitle}>故行长图</Text>
              </View>
              <View className={styles.posterClose} onClick={() => setPosterOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <ScrollView scrollY className={styles.posterScroll}>
              {isWeapp ? (
                <Canvas
                  type='2d'
                  id={POSTER_CANVAS_ID}
                  className={styles.posterCanvas}
                  style={{ width: `${posterDisplay.w}px`, height: `${posterDisplay.h}px` }}
                />
              ) : h5PosterUrl ? (
                <Image
                  src={h5PosterUrl}
                  mode='aspectFit'
                  className={styles.posterCanvas}
                  style={{ width: `${posterDisplay.w}px`, height: `${posterDisplay.h}px` }}
                />
              ) : null}
            </ScrollView>
            <View className={styles.posterActions}>
              <Button
                type='primary'
                size='md'
                block
                loading={posterStage === 'save'}
                onClick={onSaveStoryPoster}
              >
                {isWeapp ? '保存到相册' : '导出长图 PNG'}
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* 长图绘制 / 保存过程提示（渲染在最后，保证盖过 poster 浮层） */}
      <LoadingMask
        visible={posterStage === 'draw'}
        title='故行长图生成中'
        stages={['正在誊写章节…', '正在装帧手账…', '正在落款…']}
      />
    </View>
  );
};

export default StoryViewPage;
