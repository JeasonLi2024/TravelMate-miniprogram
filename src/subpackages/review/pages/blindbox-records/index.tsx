import React, { useCallback, useMemo, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon from '@/components/Icon';
import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';
import BlindboxCard from '@/components/BlindboxCard';
import { aiApi } from '@/services/api';
import type { BlindboxConstraints, BlindboxRecord } from '@/types/blindbox';
import styles from './index.module.scss';

type RecordTab = 'all' | 'pending' | 'revealed';

/** 约束兜底：存量盒子 constraints 缺失时也能渲染（降级可辨识） */
const FALLBACK_CONSTRAINTS: BlindboxConstraints = {
  budget: '不限预算',
  days: 0,
  season: '不限',
  excludes: []
};

const BlindboxRecordsPage: React.FC = () => {
  const [records, setRecords] = useState<BlindboxRecord[]>([]);
  const [todayRemaining, setTodayRemaining] = useState<number>(3);
  const [todayLimit, setTodayLimit] = useState<number>(3);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<RecordTab>('all');

  // 已揭晓卡片生成分享卡（复用 BlindboxCard，小程序码失败自动降级无码版）
  const [cardTarget, setCardTarget] = useState<BlindboxRecord | null>(null);
  const [wxacodeBase64, setWxacodeBase64] = useState('');
  const [cardLoading, setCardLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await aiApi.myBlindboxesInfo();
      setRecords(res.list || []);
      setTodayLimit(typeof res.todayLimit === 'number' ? res.todayLimit : 3);
      setTodayRemaining(typeof res.todayRemaining === 'number' ? res.todayRemaining : 3);
    } catch (e: any) {
      console.error('[blindbox-records] 加载失败:', e?.message || e);
      Taro.showToast({ title: e?.message || '加载失败，请重试', icon: 'none' });
    } finally {
      setLoading(false);
    }
  }, []);

  useDidShow(() => {
    load();
  });

  const pendingCount = useMemo(
    () => records.filter((r) => !r.revealed).length,
    [records]
  );
  const revealedCount = useMemo(
    () => records.filter((r) => r.revealed).length,
    [records]
  );

  const tabOptions: SegmentedOption<RecordTab>[] = useMemo(
    () => [
      { value: 'all', label: '全部', badge: records.length },
      { value: 'pending', label: '待开启', badge: pendingCount },
      { value: 'revealed', label: '已揭晓', badge: revealedCount }
    ],
    [records.length, pendingCount, revealedCount]
  );

  const visibleRecords = useMemo(() => {
    if (tab === 'pending') return records.filter((r) => !r.revealed);
    if (tab === 'revealed') return records.filter((r) => r.revealed);
    return records;
  }, [records, tab]);

  const openReveal = (id: string) => {
    // 记录续开：不带 budget/days 参数，揭晓页从 reveal 返回体回填 constraints
    Taro.navigateTo({ url: `/pages/blindbox/reveal?blindboxId=${id}` });
  };

  const goDraw = () => {
    Taro.navigateTo({ url: '/pages/blindbox/draw' });
  };

  const createTripFromRecord = (r: BlindboxRecord) => {
    const city = r.chosen?.city;
    if (!city) return;
    const c = r.constraints || FALLBACK_CONSTRAINTS;
    const params = [
      `city=${encodeURIComponent(city)}`,
      `name=${encodeURIComponent(city)}`,
      'source=blindbox',
      `refId=${r._id}`
    ];
    if (c.budget && c.budget !== '不限预算') {
      params.push(`budget=${encodeURIComponent(c.budget)}`);
    }
    if (c.days > 0) params.push(`days=${c.days}`);
    Taro.navigateTo({ url: `/pages/trip/create?${params.join('&')}` });
  };

  const openShareCard = (r: BlindboxRecord) => {
    if (!r.chosen?.city) return;
    setCardTarget(r);
    if (wxacodeBase64 || cardLoading) return;
    setCardLoading(true);
    aiApi
      .getWxacode()
      .then((res) => setWxacodeBase64(res.base64 || ''))
      .catch((e) => {
        console.error('[blindbox-records] 小程序码获取失败，降级无码分享卡:', e?.message || e);
        setWxacodeBase64('');
      })
      .finally(() => setCardLoading(false));
  };

  const emptyMeta = useMemo(() => {
    if (tab === 'pending') {
      return {
        title: '没有待开启的盲盒',
        desc: '之前抽的盒子都已经开完啦，去「发现 → 旅游盲盒」再抽一个吧'
      };
    }
    if (tab === 'revealed') {
      return {
        title: '还没有已揭晓的盲盒',
        desc: pendingCount > 0 ? '你还有待开启的盲盒，点上方「待开启」去揭晓吧' : '抽一个盲盒揭晓后，结果会自动归档在这里'
      };
    }
    return {
      title: '还没有盲盒记录',
      desc: '在「发现 → 旅游盲盒」抽一个盒子，未开可续开、已开可回看'
    };
  }, [tab, pendingCount]);

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在翻找你的盲盒档案…</Text>
        </View>
      </View>
    );
  }

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>盲盒记录</Text>
        <Text className={styles.sub}>你的个人盲盒档案与续开中心</Text>
      </View>

      {/* 说明卡：明确与「发现 → 旅游盲盒」的分工与联系 + 今日剩余次数 + 常驻抽新入口 */}
      <View className={styles.introCard}>
        <View className={styles.introTop}>
          <View className={styles.introTextWrap}>
            <Text className={styles.introText}>
              在「发现 → 旅游盲盒」抽取的盒子都会保存在这里。未开启的盒子严格密封，随时可继续揭晓；已揭晓的盒子可回看目的地与玩法，一键创建出行。
            </Text>
          </View>
        </View>
        <View className={styles.introFooter}>
          <View className={styles.quotaPill}>
            <Icon name='sparkles' size={24} color='#B98E5F' />
            <Text className={styles.quotaText}>
              今日剩余 <Text className={styles.quotaNum}>{todayRemaining}</Text>/{todayLimit} 次
            </Text>
          </View>
          <View className={styles.drawEntryBtn} onClick={goDraw}>
            <Icon name='gift' size={24} color='#FFFFFF' />
            <Text className={styles.drawEntryText}>去抽新盲盒</Text>
          </View>
        </View>
      </View>

      {/* 分段切换：全部 / 待开启 / 已揭晓 */}
      <View className={styles.segmentWrap}>
        <SegmentedControl<RecordTab>
          options={tabOptions}
          value={tab}
          onChange={setTab}
        />
      </View>

      {visibleRecords.length === 0 ? (
        <View className={styles.emptyWrap}>
          <Empty
            icon='gift'
            title={emptyMeta.title}
            desc={emptyMeta.desc}
            actionText='去抽新盲盒'
            onAction={goDraw}
          />
        </View>
      ) : (
        <View className={styles.list}>
          {visibleRecords.map((r) => {
            const c = r.constraints || FALLBACK_CONSTRAINTS;
            const timeText = r.createdAt ? dayjs(r.createdAt).format('YYYY-MM-DD HH:mm') : '—';
            const tagItems = [
              c.departure ? `从${c.departure}出发` : '出发城不限',
              c.budget || '预算不限',
              c.days > 0 ? `${c.days}天` : '天数不限',
              c.season || '季节不限'
            ];

            if (!r.revealed) {
              return (
                <View key={r._id} className={styles.card}>
                  <View className={styles.cardTop}>
                    <View className={styles.badgePending}>
                      <Icon name='gift' size={34} color='#B98E5F' />
                    </View>
                    <View className={styles.cardTitleWrap}>
                      <View className={styles.cardTitleRow}>
                        <Text className={styles.cardTitle}>待开启的盲盒</Text>
                        <View className={styles.statusPillPending}>
                          <Text className={styles.statusTextPending}>密封中</Text>
                        </View>
                      </View>
                      <Text className={styles.cardTime}>抽取于 {timeText}</Text>
                    </View>
                  </View>

                  <View className={styles.chipRow}>
                    {tagItems.map((label) => (
                      <View key={label} className={styles.metaChip}>
                        <Text className={styles.metaChipText}>{label}</Text>
                      </View>
                    ))}
                  </View>
                  {c.excludes && c.excludes.length > 0 && (
                    <Text className={styles.excludeText}>避开：{c.excludes.join('、')}</Text>
                  )}

                  <View className={styles.pendingHint}>
                    <Icon name='shield' size={22} color='#8B857A' />
                    <Text className={styles.pendingHintText}>
                      结果已密封保存，点击下方即可继续翻盒揭晓（不消耗今日次数）
                    </Text>
                  </View>

                  <Button
                    type='accent'
                    size='md'
                    block
                    icon='sparkles'
                    onClick={() => openReveal(r._id)}
                  >
                    继续开盒
                  </Button>
                </View>
              );
            }

            const chosen = r.chosen;
            return (
              <View key={r._id} className={`${styles.card} ${styles.cardRevealed}`}>
                <View className={styles.cardTop}>
                  <View className={styles.badgeRevealed}>
                    <Icon name='compass' size={34} color='#2E4B3F' />
                  </View>
                  <View className={styles.cardTitleWrap}>
                    <View className={styles.cardTitleRow}>
                      <Text className={styles.cityTitle}>
                        {chosen?.city || '已揭晓目的地'}
                      </Text>
                      <View className={styles.statusPillRevealed}>
                        <Text className={styles.statusTextRevealed}>已揭晓</Text>
                      </View>
                    </View>
                    <Text className={styles.cardTime}>抽取于 {timeText}</Text>
                  </View>
                </View>

                {chosen?.teaser && (
                  <Text className={styles.teaserText}>{chosen.teaser}</Text>
                )}

                {chosen?.highlights && chosen.highlights.length > 0 && (
                  <View className={styles.highlightsBox}>
                    {chosen.highlights.slice(0, 3).map((hl, idx) => (
                      <View key={idx} className={styles.highlightRow}>
                        <View className={styles.highlightDot} />
                        <Text className={styles.highlightText}>{hl}</Text>
                      </View>
                    ))}
                  </View>
                )}

                <View className={styles.chipRow}>
                  {tagItems.map((label) => (
                    <View key={label} className={styles.metaChip}>
                      <Text className={styles.metaChipText}>{label}</Text>
                    </View>
                  ))}
                </View>

                {chosen?.city && (
                  <View className={styles.actionRow}>
                    <View className={styles.actionMain}>
                      <Button
                        type='primary'
                        size='md'
                        block
                        icon='navigation'
                        onClick={() => createTripFromRecord(r)}
                      >
                        以此创建出行
                      </Button>
                    </View>
                    <View className={styles.actionSide}>
                      <Button
                        type='secondary'
                        size='md'
                        block
                        icon='image'
                        onClick={() => openShareCard(r)}
                      >
                        分享卡
                      </Button>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {cardTarget && cardTarget.chosen && (
        <BlindboxCard
          city={cardTarget.chosen.city}
          teaser={cardTarget.chosen.teaser}
          highlights={cardTarget.chosen.highlights}
          wxacodeBase64={wxacodeBase64}
          onClose={() => setCardTarget(null)}
        />
      )}
    </View>
  );
};

export default BlindboxRecordsPage;
