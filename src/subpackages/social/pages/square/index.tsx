import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Image, ScrollView } from '@tarojs/components';
import Taro, { useDidShow, useRouter } from '@tarojs/taro';
import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';
import MemberName from '@/components/MemberName';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Empty from '@/components/Empty';
import { squareApi } from '@/services/square';
import { useUserStore } from '@/stores/user';
import {
  computeMatchScore,
  SLEEP_STYLE_LABELS,
  type MatchScoreResult,
  type MatchSubject
} from '@/utils/matchScore';
import { trustMetaOf } from '@/utils/trust';
import type {
  RecruitCategory,
  RecruitPost,
  RecruitScope,
  RoomGenderRule,
  User,
  UserIdentity
} from '@/types';
import styles from './index.module.scss';

type CategoryFilter = 'all' | RecruitCategory;

interface CategoryOption {
  value: CategoryFilter;
  label: string;
}

const CAMPUS_CATEGORIES: CategoryOption[] = [
  { value: 'all', label: '全部' },
  { value: 'carpool', label: '返校拼车' },
  { value: 'room', label: '结伴拼房' },
  { value: 'trip', label: '周末周边' }
];

const PUBLIC_CATEGORIES: CategoryOption[] = [
  { value: 'all', label: '全部' },
  { value: 'carpool', label: '自驾拼车' },
  { value: 'room', label: '结伴拼房' },
  { value: 'trip', label: '徒步摄影' }
];

const ROOM_RULE_LABELS: Record<RoomGenderRule, string> = {
  same_gender: '仅限同性',
  campus_same_gender: '同校同性',
  any: '不限或异性'
};

function getCategoryLabel(scope: RecruitScope, category: RecruitCategory): string {
  const options = scope === 'campus' ? CAMPUS_CATEGORIES : PUBLIC_CATEGORIES;
  const hit = options.find((opt) => opt.value === category);
  return hit ? hit.label : '结伴招募';
}

function buildViewerSubject(user: User | null, interestTags: string[]): MatchSubject | null {
  if (!user) return null;
  const mergedTags = interestTags.length > 0 ? interestTags : user.interestTags;
  return {
    identity: user.identity,
    sleepStyle: user.socialProfile?.sleepStyle,
    budgetLevel: user.travelProfile?.budgetLevel,
    interestTags: mergedTags,
    university: user.socialProfile?.university,
    homeCity: user.socialProfile?.homeCity,
    campusCity: user.travelProfile?.campusCity,
    trustProfile: user.trustProfile
  };
}

function buildTargetSubject(post: RecruitPost): MatchSubject {
  const a = post.authorSnapshot;
  return {
    identity: a.identity,
    sleepStyle: a.sleepStyle,
    budgetLevel: a.budgetLevel,
    interestTags: a.interestTags,
    schoolDisplay: a.schoolDisplay,
    homeCity: a.homeCity,
    trustProfile: a.trustProfile
  };
}

function formatAuthorSubtitle(post: RecruitPost): string {
  const a = post.authorSnapshot;
  const place = a.schoolDisplay || (a.homeCity ? `常驻${a.homeCity}` : '');
  return [place, a.gradeOrRole, a.mbti].filter(Boolean).join(' · ');
}

const SquarePage: React.FC = () => {
  const router = useRouter();
  const paramScope = router.params?.scope;
  const hasParamScope = paramScope === 'campus' || paramScope === 'public';

  const { user, interestTags, ensureLogin } = useUserStore();

  const [scope, setScope] = useState<RecruitScope>(
    hasParamScope ? (paramScope as RecruitScope) : 'public'
  );
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [scopeReady, setScopeReady] = useState<boolean>(hasParamScope);

  const [list, setList] = useState<RecruitPost[]>([]);
  const [counts, setCounts] = useState<{ campus: number; public: number }>({
    campus: 0,
    public: 0
  });
  const [viewerIdentity, setViewerIdentity] = useState<UserIdentity>(
    user?.identity === 'student' ? 'student' : 'public'
  );
  const [loading, setLoading] = useState<boolean>(true);

  const [selectedPost, setSelectedPost] = useState<RecruitPost | null>(null);
  const [joinedTripIdHint, setJoinedTripIdHint] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  const scopeInitializedRef = useRef<boolean>(hasParamScope);
  const shownCountRef = useRef<number>(0);
  const reqIdRef = useRef<number>(0);

  const fetchList = useCallback(
    async (targetScope: RecruitScope, targetCategory: CategoryFilter) => {
      const currentReqId = ++reqIdRef.current;
      setLoading(true);
      try {
        const res = await squareApi.list({
          scope: targetScope,
          category: targetCategory === 'all' ? undefined : targetCategory
        });
        if (currentReqId !== reqIdRef.current) return;
        setList(res.list || []);
        setCounts(res.counts || { campus: 0, public: 0 });
        setViewerIdentity(res.viewerIdentity || 'public');
        setSelectedPost((prev) => {
          if (!prev) return null;
          return res.list.find((item) => item._id === prev._id) || prev;
        });
      } catch (err) {
        console.error('[square] 获取招募列表失败:', err);
        Taro.showToast({ title: '广场列表加载失败，请重试', icon: 'none' });
      } finally {
        if (currentReqId === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  // 登录初始化与未传参时的默认圈层判定
  useEffect(() => {
    let active = true;
    ensureLogin()
      .then((loggedUser) => {
        if (!active) return;
        if (!scopeInitializedRef.current) {
          const defaultScope: RecruitScope =
            loggedUser?.identity === 'student' ? 'campus' : 'public';
          scopeInitializedRef.current = true;
          setScope(defaultScope);
          setScopeReady(true);
        }
      })
      .catch((err) => {
        console.error('[square] 登录态初始化失败:', err);
        if (!active) return;
        if (!scopeInitializedRef.current) {
          scopeInitializedRef.current = true;
          setScope('public');
          setScopeReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [ensureLogin]);

  // scope / category 变化时拉取列表
  useEffect(() => {
    if (!scopeReady) return;
    fetchList(scope, category);
  }, [scopeReady, scope, category, fetchList]);

  // 页面每次显示（例如从发布页或「我的」切换身份返回）刷新登录态与列表
  useDidShow(() => {
    shownCountRef.current += 1;
    ensureLogin()
      .then((u) => {
        if (u?.identity) {
          setViewerIdentity(u.identity === 'student' ? 'student' : 'public');
        }
      })
      .catch((err) => {
        console.error('[square] useDidShow 同步登录态失败:', err);
      });
    if (shownCountRef.current > 1 && scopeReady) {
      fetchList(scope, category);
    }
  });

  const scopeOptions: SegmentedOption<RecruitScope>[] = useMemo(
    () => [
      { value: 'campus', label: '校内圈', icon: 'graduation', badge: counts.campus },
      { value: 'public', label: '社会圈', icon: 'briefcase', badge: counts.public }
    ],
    [counts.campus, counts.public]
  );

  const categoryOptions = useMemo(
    () => (scope === 'campus' ? CAMPUS_CATEGORIES : PUBLIC_CATEGORIES),
    [scope]
  );

  const viewerSubject = useMemo(
    () => buildViewerSubject(user, interestTags),
    [user, interestTags]
  );

  const matchScoreMap = useMemo(() => {
    const map: Record<string, MatchScoreResult> = {};
    list.forEach((post) => {
      map[post._id] = computeMatchScore(viewerSubject, buildTargetSubject(post));
    });
    return map;
  }, [list, viewerSubject]);

  const openDrawer = (post: RecruitPost) => {
    setJoinedTripIdHint(null);
    setSelectedPost(post);
  };

  const closeDrawer = () => {
    setSelectedPost(null);
    setJoinedTripIdHint(null);
  };

  const goProfile = () => {
    closeDrawer();
    Taro.switchTab({ url: '/pages/profile/profile' });
  };

  const goTripDetail = (tripId: string) => {
    closeDrawer();
    Taro.navigateTo({ url: `/pages/trip/detail?tripId=${tripId}` });
  };

  const goPublish = () => {
    Taro.navigateTo({ url: `/subpackages/social/pages/publish/index?scope=${scope}` });
  };

  const replacePostInList = (updated: RecruitPost) => {
    setList((prev) => prev.map((item) => (item._id === updated._id ? updated : item)));
    setSelectedPost((prev) => (prev && prev._id === updated._id ? updated : prev));
  };

  const handleApply = async (post: RecruitPost, openDrawerOnSuccess = false) => {
    if (actionLoading) return;
    if (post.scope === 'campus' && viewerIdentity !== 'student') {
      Taro.showToast({ title: '请先在「我的」切换学生身份', icon: 'none' });
      return;
    }
    setActionLoading(true);
    try {
      const res = await squareApi.apply(post._id);
      replacePostInList(res.post);
      if (res.joinedTripId) {
        setJoinedTripIdHint(res.joinedTripId);
        if (openDrawerOnSuccess) {
          setSelectedPost(res.post);
        }
        Taro.showToast({ title: '已加入同行行程', icon: 'success' });
      } else {
        if (openDrawerOnSuccess) {
          setSelectedPost(res.post);
        }
        Taro.showToast({ title: '已申请上车', icon: 'success' });
      }
    } catch (err) {
      console.error('[square] 申请上车失败:', err);
      const msg = err instanceof Error ? err.message : '申请失败，请稍后重试';
      Taro.showToast({ title: msg, icon: 'none' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelApply = async (post: RecruitPost) => {
    if (actionLoading) return;
    setActionLoading(true);
    try {
      const updated = await squareApi.cancelApply(post._id);
      replacePostInList(updated);
      setJoinedTripIdHint(null);
      Taro.showToast({ title: '已取消申请', icon: 'success' });
    } catch (err) {
      console.error('[square] 取消申请失败:', err);
      const msg = err instanceof Error ? err.message : '取消失败，请稍后重试';
      Taro.showToast({ title: msg, icon: 'none' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleClosePost = async (post: RecruitPost) => {
    if (actionLoading) return;
    setActionLoading(true);
    try {
      await squareApi.close(post._id);
      setList((prev) => prev.filter((item) => item._id !== post._id));
      closeDrawer();
      Taro.showToast({ title: '已关闭招募', icon: 'success' });
      fetchList(scope, category);
    } catch (err) {
      console.error('[square] 关闭招募失败:', err);
      const msg = err instanceof Error ? err.message : '关闭失败，请稍后重试';
      Taro.showToast({ title: msg, icon: 'none' });
    } finally {
      setActionLoading(false);
    }
  };

  const renderSelectedDrawer = () => {
    if (!selectedPost) return null;
    const a = selectedPost.authorSnapshot;
    const match =
      matchScoreMap[selectedPost._id] ||
      computeMatchScore(viewerSubject, buildTargetSubject(selectedPost));
    const trust = trustMetaOf(a.trustProfile);
    const remain = Math.max(0, selectedPost.needSpots - selectedPost.joinedCount);
    const myOpenid = user?._openid || '';
    const isMine = Boolean(myOpenid && selectedPost._openid === myOpenid);
    const hasApplied = Boolean(myOpenid && selectedPost.applicantOpenids.includes(myOpenid));
    const isFull = selectedPost.status === 'full' || remain <= 0;
    const targetTripId = joinedTripIdHint || selectedPost.tripId || null;

    const metaParts = [
      a.schoolDisplay || (a.homeCity ? `常驻${a.homeCity}` : ''),
      a.gradeOrRole,
      a.mbti,
      trust.label
    ].filter(Boolean);

    const avatarFallbackBg = a.identity === 'student' ? styles.avatarGreen : styles.avatarGold;

    return (
      <View className={styles.sheetMask} onClick={closeDrawer}>
        <View className={styles.sheetPanel} onClick={(e) => e.stopPropagation()}>
          {/* 抽屉顶部拖拽指示条 */}
          <View className={styles.sheetHandle} />

          {/* 抽屉头部：头像 + 昵称 + 背景信息 + 总契合 + 关闭 */}
          <View className={styles.sheetHeader}>
            <View className={styles.sheetAuthor}>
              {a.avatarUrl ? (
                <Image className={styles.sheetAvatar} src={a.avatarUrl} mode='aspectFill' />
              ) : (
                <View className={`${styles.sheetAvatarFallback} ${avatarFallbackBg}`}>
                  <Text className={styles.avatarChar}>{a.nickname.slice(0, 1)}</Text>
                </View>
              )}
              <View className={styles.sheetAuthorInfo}>
                <MemberName
                  nickname={a.nickname}
                  identity={a.identity}
                  iconSize={30}
                  textClassName={styles.sheetAuthorName}
                />
                <Text className={styles.sheetAuthorMeta}>
                  {metaParts.join(' · ') || '搭子新伙伴'}
                </Text>
              </View>
            </View>

            <View className={styles.sheetHeaderRight}>
              <View className={styles.drawerMatchPill}>
                <Text className={styles.drawerMatchText}>
                  契合 <Text className={styles.serifNum}>{match.total}%</Text>
                </Text>
              </View>
              <View className={styles.closeBtn} onClick={closeDrawer}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
          </View>

          <ScrollView scrollY className={styles.sheetScroll}>
            <View className={styles.sheetScrollInner}>
              {/* 5 维契合度拆解条形图 */}
              <View className={styles.drawerCard}>
                <View className={styles.drawerSectionHead}>
                  <Text className={styles.drawerSectionTitle}>5 维契合度拆解</Text>
                  <Text className={styles.drawerSectionSub}>基于双方资料本地即时测算</Text>
                </View>

                <View className={styles.dimList}>
                  {match.dimensions.map((dim) => (
                    <View key={dim.key} className={styles.dimRow}>
                      <Text className={styles.dimLabel}>{dim.label}</Text>
                      <View className={styles.dimTrack}>
                        <View
                          className={styles.dimFill}
                          style={{ width: `${Math.max(8, Math.min(100, dim.score))}%` }}
                        />
                      </View>
                      <Text className={styles.dimScore}>{dim.score}</Text>
                    </View>
                  ))}
                </View>

                {(match.highlights.length > 0 || match.cautions.length > 0) && (
                  <View className={styles.insightWrap}>
                    {match.highlights.map((item) => (
                      <View key={`hl_${item}`} className={styles.highlightChip}>
                        <Icon name='check' size={22} color='#2E4B3F' />
                        <Text className={styles.highlightText}>{item}</Text>
                      </View>
                    ))}
                    {match.cautions.map((item) => (
                      <View key={`ca_${item}`} className={styles.cautionChip}>
                        <Icon name='shield' size={22} color='#8C6334' />
                        <Text className={styles.cautionText}>{item}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {/* 招募详情块 */}
              <View className={styles.drawerCard}>
                <Text className={styles.drawerRecruitTitle}>{selectedPost.title}</Text>

                <View className={styles.detailGrid}>
                  <View className={styles.detailItem}>
                    <Icon name='pin' size={24} color='#2E4B3F' />
                    <Text className={styles.detailLabel}>路线</Text>
                    <Text className={styles.detailVal}>{selectedPost.routeText}</Text>
                  </View>
                  <View className={styles.detailItem}>
                    <Icon name='calendar' size={24} color='#2E4B3F' />
                    <Text className={styles.detailLabel}>时间</Text>
                    <Text className={styles.detailVal}>{selectedPost.dateText}</Text>
                  </View>
                  <View className={styles.detailItem}>
                    <Icon name='wallet' size={24} color='#B98E5F' />
                    <Text className={styles.detailLabel}>预算</Text>
                    <Text className={styles.detailVal}>
                      {selectedPost.budgetText || '按实际 AA 分摊'}
                    </Text>
                  </View>
                  <View className={styles.detailItem}>
                    <Icon name='users' size={24} color='#2E4B3F' />
                    <Text className={styles.detailLabel}>名额</Text>
                    <Text className={styles.detailVal}>
                      {isFull
                        ? `已满员（${selectedPost.joinedCount}/${selectedPost.needSpots}）`
                        : `还缺 ${remain} 人（共招 ${selectedPost.needSpots} 人）`}
                    </Text>
                  </View>
                </View>

                <View className={styles.drawerTagRow}>
                  {selectedPost.roomGenderRule && (
                    <View className={styles.ruleBadge}>
                      <Icon name='shield' size={20} color='#8C6334' />
                      <Text className={styles.ruleBadgeText}>
                        拼房：{ROOM_RULE_LABELS[selectedPost.roomGenderRule]}
                      </Text>
                    </View>
                  )}
                  {a.sleepStyle && (
                    <View className={styles.softTag}>
                      <Text className={styles.softTagText}>
                        作息：{SLEEP_STYLE_LABELS[a.sleepStyle]}
                      </Text>
                    </View>
                  )}
                  {selectedPost.habitTags.map((tag) => (
                    <View key={`hb_${tag}`} className={styles.softTag}>
                      <Text className={styles.softTagText}>{tag}</Text>
                    </View>
                  ))}
                </View>

                {a.interestTags && a.interestTags.length > 0 && (
                  <View className={styles.interestBlock}>
                    <Text className={styles.interestLabel}>发起人旅行兴趣</Text>
                    <View className={styles.interestWrap}>
                      {a.interestTags.map((tag) => (
                        <View key={`in_${tag}`} className={styles.interestPill}>
                          <Text className={styles.interestText}>{tag}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}
              </View>
            </View>
          </ScrollView>

          {/* 抽屉底部操作区 */}
          <View className={styles.sheetFooter}>
            {isMine && (
              <Button
                type='danger'
                size='lg'
                block
                loading={actionLoading}
                onClick={() => handleClosePost(selectedPost)}
              >
                关闭招募
              </Button>
            )}

            {!isMine && hasApplied && (
              <View className={styles.footerDual}>
                {targetTripId && (
                  <View className={styles.footerFlexMain}>
                    <Button
                      type='primary'
                      size='lg'
                      block
                      icon='route'
                      onClick={() => goTripDetail(targetTripId)}
                    >
                      进入同行行程
                    </Button>
                  </View>
                )}
                <View className={targetTripId ? styles.footerFlexSide : styles.footerFlexMain}>
                  <Button
                    type='secondary'
                    size='lg'
                    block
                    loading={actionLoading}
                    onClick={() => handleCancelApply(selectedPost)}
                  >
                    取消申请
                  </Button>
                </View>
              </View>
            )}

            {!isMine && !hasApplied && selectedPost.scope === 'campus' && viewerIdentity !== 'student' && (
              <View className={styles.identityGateFooter}>
                <Text className={styles.identityGateHint}>
                  申请校内招募需先在「我的」切换学生身份
                </Text>
                <Button type='accent' size='lg' block onClick={goProfile}>
                  去「我的」切换学生身份
                </Button>
              </View>
            )}

            {!isMine &&
              !hasApplied &&
              !(selectedPost.scope === 'campus' && viewerIdentity !== 'student') && (
                <Button
                  type={isFull ? 'secondary' : 'primary'}
                  size='lg'
                  block
                  disabled={isFull}
                  loading={actionLoading}
                  onClick={() => handleApply(selectedPost, false)}
                >
                  {isFull ? '该招募已满员' : '立即申请上车'}
                </Button>
              )}
          </View>
        </View>
      </View>
    );
  };

  const isCampusMaskedNotice = scope === 'campus' && viewerIdentity !== 'student';

  return (
    <View className={styles.page}>
      {/* 顶部双圈切换 */}
      <View className={styles.topSection}>
        <View className={styles.headerTextRow}>
          <Text className={styles.pageTitle}>搭子广场</Text>
          <Text className={styles.pageSubtitle}>先看作息与契合度，再决定同路出发</Text>
        </View>

        <SegmentedControl<RecruitScope>
          options={scopeOptions}
          value={scope}
          onChange={(nextScope) => setScope(nextScope)}
        />

        {/* 非学生浏览校内圈只读脱敏条 */}
        {isCampusMaskedNotice && (
          <View className={styles.maskedNotice} onClick={goProfile}>
            <View className={styles.maskedIcon}>
              <Icon name='shield' size={32} color='#8C6334' />
            </View>
            <Text className={styles.maskedText}>
              当前为大众身份浏览校内圈：已隐藏高校详细校区与具体车次号；申请上车或发布校内招募请先在「我的」切换学生身份。
            </Text>
          </View>
        )}

        {/* 细分分类胶囊筛选 */}
        <View className={styles.categoryRow}>
          {categoryOptions.map((opt) => {
            const active = category === opt.value;
            return (
              <View
                key={opt.value}
                className={`${styles.catPill} ${active ? styles.catPillActive : ''}`}
                onClick={() => setCategory(opt.value)}
              >
                <Text className={`${styles.catText} ${active ? styles.catTextActive : ''}`}>
                  {opt.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {/* 招募卡片列表 */}
      <View className={styles.listSection}>
        {loading && list.length === 0 && (
          <View className={styles.skeletonList}>
            {[0, 1, 2].map((idx) => (
              <View key={idx} className={styles.skeletonCard}>
                <View className={styles.skeletonHead} />
                <View className={styles.skeletonLineLg} />
                <View className={styles.skeletonLineMd} />
              </View>
            ))}
          </View>
        )}

        {!loading && list.length === 0 && (
          <View className={styles.emptyCard}>
            <Empty
              icon='compass'
              title={scope === 'campus' ? '校内圈暂时还没有招募' : '社会圈暂时还没有招募'}
              desc={
                category !== 'all'
                  ? '当前分类下暂无招募帖，试试查看全部分类或自己发起一条吧'
                  : '还没有人发布匹配条件的新招募，发一条招募让同频搭子找到你'
              }
              actionText={category !== 'all' ? '查看全部' : '发布招募'}
              onAction={category !== 'all' ? () => setCategory('all') : goPublish}
            />
          </View>
        )}

        {list.map((post) => {
          const a = post.authorSnapshot;
          const match = matchScoreMap[post._id];
          const remain = Math.max(0, post.needSpots - post.joinedCount);
          const myOpenid = user?._openid || '';
          const isMine = Boolean(myOpenid && post._openid === myOpenid);
          const hasApplied = Boolean(myOpenid && post.applicantOpenids.includes(myOpenid));
          const isFull = post.status === 'full' || remain <= 0;
          const subtitle = formatAuthorSubtitle(post);
          const catLabel = getCategoryLabel(post.scope, post.category);
          const avatarFallbackBg = a.identity === 'student' ? styles.avatarGreen : styles.avatarGold;

          return (
            <View key={post._id} className={styles.card} onClick={() => openDrawer(post)}>
              {/* 发起人行 */}
              <View className={styles.authorRow}>
                <View className={styles.authorLeft}>
                  {a.avatarUrl ? (
                    <Image className={styles.avatar} src={a.avatarUrl} mode='aspectFill' />
                  ) : (
                    <View className={`${styles.avatarFallback} ${avatarFallbackBg}`}>
                      <Text className={styles.avatarChar}>{a.nickname.slice(0, 1)}</Text>
                    </View>
                  )}
                  <View className={styles.authorMetaCol}>
                    <MemberName
                      nickname={a.nickname}
                      identity={a.identity}
                      iconSize={26}
                      textClassName={styles.authorNickname}
                    />
                    {subtitle && <Text className={styles.authorSub}>{subtitle}</Text>}
                  </View>
                </View>

                <View className={styles.matchPill}>
                  <Text className={styles.matchText}>
                    契合 <Text className={styles.serifNum}>{match ? match.total : 75}%</Text>
                  </Text>
                </View>
              </View>

              {/* 标题 + 标签胶囊 */}
              <Text className={styles.cardTitle}>{post.title}</Text>

              <View className={styles.metaPillRow}>
                <View className={styles.catBadge}>
                  <Text className={styles.catBadgeText}>{catLabel}</Text>
                </View>
                <View className={styles.infoPill}>
                  <Icon name='calendar' size={20} color='#8B857A' />
                  <Text className={styles.infoPillText}>{post.dateText}</Text>
                </View>
                {post.budgetText && (
                  <View className={styles.infoPill}>
                    <Text className={styles.infoPillText}>{post.budgetText}</Text>
                  </View>
                )}
                <View className={isFull ? styles.fullPill : styles.spotPill}>
                  <Text className={isFull ? styles.fullPillText : styles.spotPillText}>
                    {isFull ? '已满员' : `差 ${remain} 人`}
                  </Text>
                </View>
              </View>

              {/* 路线行 */}
              <View className={styles.routeRow}>
                <Icon name='pin' size={26} color='#8B857A' />
                <Text className={styles.routeText}>{post.routeText}</Text>
              </View>

              {/* 习惯标签 & 拼房规则 */}
              {(post.habitTags.length > 0 || post.roomGenderRule) && (
                <View className={styles.habitRow}>
                  {post.roomGenderRule && (
                    <View className={styles.roomRuleTag}>
                      <Text className={styles.roomRuleText}>
                        {ROOM_RULE_LABELS[post.roomGenderRule]}
                      </Text>
                    </View>
                  )}
                  {post.habitTags.map((tag) => (
                    <View key={tag} className={styles.habitTag}>
                      <Text className={styles.habitTagText}>{tag}</Text>
                    </View>
                  ))}
                </View>
              )}

              {/* 卡片底栏 */}
              <View className={styles.cardFooter}>
                <View className={styles.cardFooterLeft}>
                  {a.sleepStyle && (
                    <View className={styles.sleepTag}>
                      <Icon name='clock' size={22} color='#8B857A' />
                      <Text className={styles.sleepText}>{SLEEP_STYLE_LABELS[a.sleepStyle]}</Text>
                    </View>
                  )}
                  {post.tripId && (
                    <View className={styles.tripBoundTag}>
                      <Icon name='route' size={22} color='#2E4B3F' />
                      <Text className={styles.tripBoundText}>已绑定行程</Text>
                    </View>
                  )}
                </View>

                <View
                  className={styles.cardFooterActions}
                  onClick={(e) => e.stopPropagation()}
                >
                  {isMine && (
                    <Button type='secondary' size='sm' onClick={() => openDrawer(post)}>
                      查看名片
                    </Button>
                  )}
                  {!isMine && hasApplied && (
                    <Button type='secondary' size='sm' onClick={() => openDrawer(post)}>
                      已申请
                    </Button>
                  )}
                  {!isMine && !hasApplied && isFull && (
                    <Button type='secondary' size='sm' disabled>
                      已满员
                    </Button>
                  )}
                  {!isMine && !hasApplied && !isFull && (
                    <View className={styles.dualActionRow}>
                      <Button type='secondary' size='sm' onClick={() => openDrawer(post)}>
                        看名片
                      </Button>
                      <Button
                        type='primary'
                        size='sm'
                        loading={actionLoading}
                        onClick={() => handleApply(post, true)}
                      >
                        申请上车
                      </Button>
                    </View>
                  )}
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {/* 右下角悬浮发布 FAB */}
      <View className={styles.fabBtn} onClick={goPublish}>
        <Icon name='plus' size={28} color='#FFFFFF' />
        <Text className={styles.fabText}>发布招募</Text>
      </View>

      {/* 队友背景名片 & 5 维契合度抽屉 */}
      {renderSelectedDrawer()}
    </View>
  );
};

export default SquarePage;
