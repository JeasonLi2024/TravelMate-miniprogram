import React, { useEffect, useState } from 'react';
import { View, Text, Image } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import Button from '@/components/Button';
import LoadingMask from '@/components/LoadingMask';
import Empty from '@/components/Empty';
import Icon from '@/components/Icon';
import SectionTitle from '@/components/SectionTitle';
import { aiApi, videopackApi, tripApi } from '@/services/api';
import type { VideoPack, Trip } from '@/types';
import styles from './view.module.scss';

const APPLY_STEPS = [
  '1. 保存本页分镜表与字幕文案',
  '2. 按分镜顺序在剪辑 App 中排列照片（每张按时长）',
  '3. 套用对应滤镜与转场效果',
  '4. 在平台曲库内选用同风格正版 BGM',
  '5. 按开场/结尾文案制作首尾字幕'
];

const VideopackViewPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';

  const [trip, setTrip] = useState<Trip | null>(null);
  const [pack, setPack] = useState<VideoPack | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const load = async (silent = false) => {
    try {
      const [t, p] = await Promise.all([
        tripApi.getTrip(tripId),
        videopackApi.getPack(tripId)
      ]);
      setTrip(t);
      setPack(p);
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
      const p = await aiApi.videopack(tripId, '30s');
      setPack(p);
      Taro.showToast({ title: '素材包已生成', icon: 'success' });
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '生成失败', icon: 'none' });
    } finally {
      setGenerating(false);
    }
  };

  const copyCaptions = () => {
    if (!pack) return;
    const totalSec = pack.storyboard.reduce((s, sh) => s + sh.durationSec, 0);
    const text = [
      `${trip?.title || '旅行素材包'}（${totalSec}s）`,
      `开场：${pack.script.open}`,
      ...pack.storyboard.map(
        (sh) => `镜头${sh.shotId}｜${sh.durationSec}s｜${sh.caption}｜${sh.transition}｜${sh.filter}`
      ),
      `结尾：${pack.script.ending}`,
      `BGM：${pack.bgm.mood} ${pack.bgm.bpm}bpm`
    ].join('\n');
    Taro.setClipboardData({ data: text });
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在整理素材…</Text>
        </View>
      </View>
    );
  }

  const totalSec = pack
    ? pack.storyboard.reduce((s, sh) => s + sh.durationSec, 0)
    : 0;

  return (
    <View className={styles.page}>
      {generating && (
        <LoadingMask
          visible
          title='素材编排中'
          stages={['正在挑选高光照片…', '正在按时间轴排布…', '正在匹配字幕与转场…']}
        />
      )}

      {!pack ? (
        <Empty
          icon='film'
          title='还没有素材包'
          desc='按打卡照片自动生成 30s 短视频分镜与字幕'
          actionText='生成素材包'
          onAction={generate}
        />
      ) : (
        <View>
          <SectionTitle
            title='分镜表'
            subtitle={`${pack.storyboard.length} 个镜头 · 约 ${Math.round(totalSec)}s · ${pack.durationTemplate}`}
            actionText='一键复制'
            onAction={copyCaptions}
          />

          <View className={styles.shotList}>
            {pack.storyboard.map((sh, i) => (
              <View key={sh.shotId} className={styles.shotRow}>
                <Text className={styles.shotIndex}>{i + 1}</Text>
                <Image
                  className={styles.shotThumb}
                  src={sh.photoUrl || sh.photoRef}
                  mode='aspectFill'
                />
                <View className={styles.shotBody}>
                  <Text className={styles.shotCaption}>{sh.caption}</Text>
                  <Text className={styles.shotMeta}>
                    {sh.durationSec}s · {sh.transition} · {sh.filter}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* 开场 / 结尾 */}
          <View className={styles.scriptCard}>
            <View className={styles.scriptRow}>
              <Text className={styles.scriptLabel}>开场</Text>
              <Text className={styles.scriptText}>{pack.script.open}</Text>
            </View>
            <View className={styles.scriptRow}>
              <Text className={styles.scriptLabel}>结尾</Text>
              <Text className={styles.scriptText}>{pack.script.ending}</Text>
            </View>
          </View>

          {/* BGM 建议 */}
          <SectionTitle title='BGM 建议' subtitle='请在平台曲库内选用正版音乐' />
          <View className={styles.bgmCard}>
            <View className={styles.bgmHead}>
              <Text className={styles.bgmMood}>{pack.bgm.mood}</Text>
              <Text className={styles.bgmBpm}>{pack.bgm.bpm} bpm</Text>
            </View>
            <View className={styles.bgmTags}>
              {pack.bgm.styleTags.map((t) => (
                <Text key={t} className={styles.bgmTag}>
                  {t}
                </Text>
              ))}
            </View>
            <View className={styles.bgmTracks}>
              {pack.bgm.tracks.map((t, i) => (
                <Text key={i} className={styles.bgmTrack}>
                  · {t}
                </Text>
              ))}
            </View>
          </View>

          {/* 套用指南 */}
          <View className={styles.guideCard} onClick={() => setGuideOpen((v) => !v)}>
            <Text className={styles.guideTitle}>剪辑套用指南</Text>
            <Icon
              name={guideOpen ? 'arrow-down' : 'arrow-up'}
              size={24}
              color='#8B857A'
            />
          </View>
          {guideOpen && (
            <View className={styles.guidePanel}>
              {APPLY_STEPS.map((s) => (
                <Text key={s} className={styles.guideStep}>
                  {s}
                </Text>
              ))}
            </View>
          )}

          <View className={styles.footer}>
            <Button type='secondary' size='lg' block onClick={copyCaptions}>
              一键复制全部字幕
            </Button>
          </View>
        </View>
      )}
    </View>
  );
};

export default VideopackViewPage;
