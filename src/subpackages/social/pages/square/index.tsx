import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Image, ScrollView, Input, Textarea } from '@tarojs/components';
import Taro, { useDidShow, useRouter } from '@tarojs/taro';
import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';
import MemberName from '@/components/MemberName';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Empty from '@/components/Empty';
import { squareApi } from '@/services/square';
import { requestSubscribes } from '@/utils/subscribe';
import { useUserStore } from '@/stores/user';
import {
  computeMatchScore,
  SLEEP_STYLE_LABELS,
  type MatchScoreResult,
  type MatchSubject
} from '@/utils/matchScore';
import { trustMetaOf } from '@/utils/trust';
import type {
  ContactChannel,
  RecruitCategory,
  RecruitContact,
  RecruitPost,
  RecruitScope,
  RoomGenderRule,
  User,
  UserIdentity
} from '@/types';
import styles from './index.module.scss';

const CONTACT_CHANNEL_LABELS: Record<ContactChannel, string> = {
  wechat: '微信',
  qq: 'QQ',
  email: '邮箱'
};

const CONTACT_CHANNEL_OPTIONS: { value: ContactChannel; label: string; placeholder: string }[] = [
  { value: 'wechat', label: '微信', placeholder: '请输入你的微信号' },
  { value: 'qq', label: 'QQ', placeholder: '请输入你的 QQ 号' },
  { value: 'email', label: '邮箱', placeholder: '请输入你的联系邮箱' }
];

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
  const paramRecruitId = router.params?.recruitId ? String(router.params.recruitId) : '';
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

  // 申请上车弹窗表单状态（自我介绍 + 联系方式）
  const [applyTarget, setApplyTarget] = useState<RecruitPost | null>(null);
  const [applyIntro, setApplyIntro] = useState('');
  const [applyChannel, setApplyChannel] = useState<ContactChannel>('wechat');
  const [applyContactVal, setApplyContactVal] = useState('');
  const [applyContactNote, setApplyContactNote] = useState('');

  const scopeInitializedRef = useRef<boolean>(hasParamScope);
  const shownCountRef = useRef<number>(0);
  const reqIdRef = useRef<number>(0);
  const deepLinkOpenedRef = useRef<boolean>(false);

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
        const rows = res.list || [];
        setList(rows);
        setCounts(res.counts || { campus: 0, public: 0 });
        setViewerIdentity(res.viewerIdentity || 'public');
        setSelectedPost((prev) => {
          if (!prev) return null;
          return rows.find((item) => item._id === prev._id) || prev;
        });
        // 从消息提醒跳转时自动展开目标招募抽屉
        if (paramRecruitId && !deepLinkOpenedRef.current) {
          const hit = rows.find((item) => item._id === paramRecruitId);
          if (hit) {
            deepLinkOpenedRef.current = true;
            setSelectedPost(hit);
          }
        }
      } catch (err) {
        console.error('[square] 获取招募列表失败:', err);
        Taro.showToast({ title: '广场列表加载失败，请重试', icon: 'none' });
      } finally {
        if (currentReqId === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [paramRecruitId]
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

  const copyContact = (contact: RecruitContact) => {
    const label = CONTACT_CHANNEL_LABELS[contact.channel] || '联系方式';
    Taro.setClipboardData({
      data: contact.value,
      success: () => {
        Taro.showToast({ title: `已复制${label}号`, icon: 'success' });
      }
    });
  };

  const openApplyModal = (post: RecruitPost) => {
    if (post.scope === 'campus' && viewerIdentity !== 'student') {
      Taro.showToast({ title: '请先在「我的」切换学生身份', icon: 'none' });
      return;
    }
    try {
      const cached = Taro.getStorageSync('square_last_contact');
      if (cached && typeof cached === 'object' && cached.value) {
        if (cached.channel === 'wechat' || cached.channel === 'qq' || cached.channel === 'email') {
          setApplyChannel(cached.channel);
        }
        setApplyContactVal(String(cached.value));
        setApplyContactNote(String(cached.note || ''));
      }
    } catch {
      // 忽略缓存读取异常
    }
    setApplyIntro('');
    setApplyTarget(post);
  };

  const closeApplyModal = () => {
    setApplyTarget(null);
  };

  const submitApply = async () => {
    if (!applyTarget || actionLoading) return;
    const cleanIntro = applyIntro.trim();
    const cleanVal = applyContactVal.trim();
    const cleanNote = applyContactNote.trim();
    if (cleanIntro.length < 2) {
      Taro.showToast({ title: '请填写 2-60 字自我介绍', icon: 'none' });
      return;
    }
    if (cleanVal.length < 2) {
      Taro.showToast({ title: '请填写有效的联系方式', icon: 'none' });
      return;
    }
    const contact: RecruitContact = {
      channel: applyChannel,
      value: cleanVal,
      ...(cleanNote ? { note: cleanNote } : {})
    };

    // 手势内同步请求微信一次性订阅消息授权（拒绝/未配/H5 均静默放行）
    await requestSubscribes(['tripRemind']);

    setActionLoading(true);
    try {
      const res = await squareApi.apply(applyTarget._id, { intro: cleanIntro, contact });
      try {
        Taro.setStorageSync('square_last_contact', contact);
      } catch {
        // 忽略本地缓存写入失败
      }
      replacePostInList(res.post);
      setSelectedPost(res.post);
      setApplyTarget(null);
      Taro.showToast({ title: '已提交申请，等待发起人确认', icon: 'none' });
    } catch (err) {
      console.error('[square] 申请上车失败:', err);
      const msg = err instanceof Error ? err.message : '申请失败，请稍后重试';
      Taro.showToast({ title: msg, icon: 'none' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleReview = async (
    post: RecruitPost,
    applicantId: string,
    decision: 'approve' | 'reject' | 'remove'
  ) => {
    if (actionLoading) return;
    setActionLoading(true);
    try {
      const updated = await squareApi.review(post._id, applicantId, decision);
      replacePostInList(updated);
      const msg =
        decision === 'approve'
          ? '已同意上车并解锁联系方式'
          : decision === 'remove'
            ? '已移出队伍'
            : '已婉拒该申请';
      Taro.showToast({ title: msg, icon: 'success' });
    } catch (err) {
      console.error('[square] 审核申请失败:', err);
      const msg = err instanceof Error ? err.message : '操作失败，请稍后重试';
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
      Taro.showToast({ title: '已撤回申请', icon: 'success' });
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
    const isMine = Boolean(selectedPost.isMine);
    const applyStatus = selectedPost.myApplyStatus || (selectedPost.hasApplied ? 'approved' : 'none');
    const isFull = selectedPost.status === 'full' || remain <= 0;
    const targetTripId = joinedTripIdHint || selectedPost.tripId || null;
    const apps = selectedPost.applications || [];
    const pendingApps = apps.filter((item) => item.status === 'pending');
    const approvedApps = apps.filter((item) => item.status === 'approved');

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

                {!isMine && applyStatus === 'none' && selectedPost.hasAuthorContact && (
                  <View className={styles.contactLockedHint}>
                    <Icon name='shield' size={24} color='#8C6334' />
                    <Text className={styles.contactLockedText}>
                      发起人已留联系方式，提交申请并通过审核后双方互相解锁
                    </Text>
                  </View>
                )}
              </View>

              {/* 申请者视角：审核状态与联系方式解锁 */}
              {!isMine && applyStatus === 'pending' && (
                <View className={styles.statusNoticeCard}>
                  <Icon name='clock' size={28} color='#B98E5F' />
                  <View className={styles.statusNoticeBody}>
                    <Text className={styles.statusNoticeTitle}>申请审核中 · 已通知发起人</Text>
                    <Text className={styles.statusNoticeDesc}>
                      发起人同意后，将自动为你解锁联系方式并发送消息提醒（可在首页右上角铃铛查看）。
                    </Text>
                  </View>
                </View>
              )}

              {!isMine && applyStatus === 'rejected' && (
                <View className={styles.statusNoticeCard}>
                  <Icon name='shield' size={28} color='#8B857A' />
                  <View className={styles.statusNoticeBody}>
                    <Text className={styles.statusNoticeTitle}>本次未能同行</Text>
                    <Text className={styles.statusNoticeDesc}>
                      可以去广场看看其他同频搭子，也可以重新发起申请补充说明。
                    </Text>
                  </View>
                </View>
              )}

              {!isMine && applyStatus === 'approved' && (
                <View className={styles.contactUnlockedCard}>
                  <View className={styles.contactUnlockedHead}>
                    <Icon name='check' size={26} color='#2E4B3F' />
                    <Text className={styles.contactUnlockedTitle}>已上车 · 联系发起人</Text>
                  </View>
                  {selectedPost.unlockedAuthorContact ? (
                    <View className={styles.contactRow}>
                      <View className={styles.contactValCol}>
                        <Text className={styles.contactChannelText}>
                          {CONTACT_CHANNEL_LABELS[selectedPost.unlockedAuthorContact.channel] || '联系'}：
                          {selectedPost.unlockedAuthorContact.value}
                        </Text>
                        {selectedPost.unlockedAuthorContact.note && (
                          <Text className={styles.contactNoteText}>
                            备注：{selectedPost.unlockedAuthorContact.note}
                          </Text>
                        )}
                      </View>
                      <View
                        className={styles.copyBtn}
                        onClick={() => copyContact(selectedPost.unlockedAuthorContact!)}
                      >
                        <Text className={styles.copyBtnText}>复制</Text>
                      </View>
                    </View>
                  ) : (
                    <Text className={styles.contactNoteText}>
                      发起人暂未填写联系方式，如已绑定行程可点击下方「进入同行行程」协作。
                    </Text>
                  )}
                </View>
              )}

              {/* 发起人视角：自己留存的联系方式 + 申请与上车名单审核 */}
              {isMine && (
                <View className={styles.drawerCard}>
                  <View className={styles.drawerSectionHead}>
                    <Text className={styles.drawerSectionTitle}>申请与上车名单</Text>
                    <Text className={styles.drawerSectionSub}>
                      待审 {pendingApps.length} · 已上车 {approvedApps.length}/{selectedPost.needSpots}
                    </Text>
                  </View>

                  {selectedPost.unlockedAuthorContact && (
                    <View className={styles.myContactSummary}>
                      <Text className={styles.myContactText}>
                        我预留的{CONTACT_CHANNEL_LABELS[selectedPost.unlockedAuthorContact.channel]}：
                        {selectedPost.unlockedAuthorContact.value}
                      </Text>
                    </View>
                  )}

                  {pendingApps.length === 0 && approvedApps.length === 0 ? (
                    <Text className={styles.emptyAppText}>
                      暂时还没有人申请上车，有新申请会通过站内消息提醒你
                    </Text>
                  ) : (
                    <View className={styles.appList}>
                      {pendingApps.map((app) => (
                        <View key={app.applicantId} className={styles.appItem}>
                          <View className={styles.appTop}>
                            <MemberName
                              nickname={app.nickname}
                              identity={app.identity}
                              iconSize={26}
                              textClassName={styles.appName}
                            />
                            <View className={styles.appStatusPending}>
                              <Text className={styles.appStatusPendingText}>待审核</Text>
                            </View>
                          </View>
                          <Text className={styles.appMeta}>
                            {[app.schoolDisplay || (app.homeCity ? `常驻${app.homeCity}` : ''), app.gradeOrRole, app.mbti]
                              .filter(Boolean)
                              .join(' · ') || '同频伙伴'}
                          </Text>
                          {app.intro && <Text className={styles.appIntro}>“{app.intro}”</Text>}
                          <View className={styles.appActions}>
                            <View className={styles.appActionBtn}>
                              <Button
                                type='secondary'
                                size='sm'
                                block
                                loading={actionLoading}
                                onClick={() => handleReview(selectedPost, app.applicantId, 'reject')}
                              >
                                婉拒
                              </Button>
                            </View>
                            <View className={styles.appActionBtn}>
                              <Button
                                type='primary'
                                size='sm'
                                block
                                loading={actionLoading}
                                onClick={() => handleReview(selectedPost, app.applicantId, 'approve')}
                              >
                                同意上车
                              </Button>
                            </View>
                          </View>
                        </View>
                      ))}

                      {approvedApps.map((app) => (
                        <View key={app.applicantId} className={styles.appItemApproved}>
                          <View className={styles.appTop}>
                            <MemberName
                              nickname={app.nickname}
                              identity={app.identity}
                              iconSize={26}
                              textClassName={styles.appName}
                            />
                            <View className={styles.appStatusApproved}>
                              <Text className={styles.appStatusApprovedText}>已上车</Text>
                            </View>
                          </View>
                          {app.intro && <Text className={styles.appIntro}>“{app.intro}”</Text>}
                          {app.contact && (
                            <View className={styles.contactRow}>
                              <Text className={styles.contactChannelText}>
                                {CONTACT_CHANNEL_LABELS[app.contact.channel]}：{app.contact.value}
                              </Text>
                              <View
                                className={styles.copyBtn}
                                onClick={() => copyContact(app.contact!)}
                              >
                                <Text className={styles.copyBtnText}>复制</Text>
                              </View>
                            </View>
                          )}
                          <View className={styles.removeRow}>
                            <Text
                              className={styles.removeLink}
                              onClick={() => handleReview(selectedPost, app.applicantId, 'remove')}
                            >
                              移出队伍
                            </Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              )}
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

            {!isMine && applyStatus === 'approved' && (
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
                    取消上车
                  </Button>
                </View>
              </View>
            )}

            {!isMine && applyStatus === 'pending' && (
              <Button
                type='secondary'
                size='lg'
                block
                loading={actionLoading}
                onClick={() => handleCancelApply(selectedPost)}
              >
                撤回申请
              </Button>
            )}

            {!isMine &&
              (applyStatus === 'none' || applyStatus === 'rejected') &&
              selectedPost.scope === 'campus' &&
              viewerIdentity !== 'student' && (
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
              (applyStatus === 'none' || applyStatus === 'rejected') &&
              !(selectedPost.scope === 'campus' && viewerIdentity !== 'student') && (
                <Button
                  type={isFull ? 'secondary' : 'primary'}
                  size='lg'
                  block
                  disabled={isFull}
                  loading={actionLoading}
                  onClick={() => openApplyModal(selectedPost)}
                >
                  {isFull
                    ? '该招募已满员'
                    : applyStatus === 'rejected'
                      ? '重新申请上车'
                      : '申请上车并留联系方式'}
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
          const isMine = Boolean(post.isMine);
          const applyStatus = post.myApplyStatus || (post.hasApplied ? 'approved' : 'none');
          const pendingCnt = post.pendingCount || 0;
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
                    <Button
                      type={pendingCnt > 0 ? 'accent' : 'secondary'}
                      size='sm'
                      onClick={() => openDrawer(post)}
                    >
                      {pendingCnt > 0 ? `待审 ${pendingCnt} 人` : '管理名单'}
                    </Button>
                  )}
                  {!isMine && applyStatus === 'approved' && (
                    <Button type='primary' size='sm' onClick={() => openDrawer(post)}>
                      已上车·联系
                    </Button>
                  )}
                  {!isMine && applyStatus === 'pending' && (
                    <Button type='secondary' size='sm' onClick={() => openDrawer(post)}>
                      待发起人确认
                    </Button>
                  )}
                  {!isMine && (applyStatus === 'none' || applyStatus === 'rejected') && isFull && (
                    <Button type='secondary' size='sm' disabled>
                      已满员
                    </Button>
                  )}
                  {!isMine && (applyStatus === 'none' || applyStatus === 'rejected') && !isFull && (
                    <View className={styles.dualActionRow}>
                      <Button type='secondary' size='sm' onClick={() => openDrawer(post)}>
                        看名片
                      </Button>
                      <Button
                        type='primary'
                        size='sm'
                        loading={actionLoading}
                        onClick={() => openApplyModal(post)}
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

      {/* 申请上车弹窗：自我介绍 + 联系方式交换 */}
      {applyTarget && (
        <View className={styles.sheetMask} onClick={closeApplyModal}>
          <View className={styles.applyPanel} onClick={(e) => e.stopPropagation()}>
            <View className={styles.sheetHandle} />
            <View className={styles.applyHead}>
              <Text className={styles.applyTitle}>申请上车 · 留联系方式</Text>
              <View className={styles.closeBtn} onClick={closeApplyModal}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <Text className={styles.applySub}>
              目标：{applyTarget.title}（发起人通过后双方互见联系方式）
            </Text>

            <View className={styles.applyField}>
              <Text className={styles.applyLabel}>简短自我介绍（2-60 字）</Text>
              <Textarea
                className={styles.applyTextarea}
                value={applyIntro}
                maxlength={60}
                placeholder='例如：同城出发，准点不鸽，性格好相处，想一起 AA 拼车～'
                onInput={(e) => setApplyIntro(e.detail.value)}
              />
            </View>

            <View className={styles.applyField}>
              <Text className={styles.applyLabel}>你的联系方式（仅发起人审核时可见）</Text>
              <View className={styles.channelRow}>
                {CONTACT_CHANNEL_OPTIONS.map((opt) => {
                  const active = applyChannel === opt.value;
                  return (
                    <View
                      key={opt.value}
                      className={`${styles.channelPill} ${active ? styles.channelPillActive : ''}`}
                      onClick={() => setApplyChannel(opt.value)}
                    >
                      <Text className={active ? styles.channelTextActive : styles.channelText}>
                        {opt.label}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <Input
                className={styles.applyInput}
                value={applyContactVal}
                maxlength={40}
                placeholder={
                  CONTACT_CHANNEL_OPTIONS.find((x) => x.value === applyChannel)?.placeholder ||
                  '请输入联系方式'
                }
                onInput={(e) => setApplyContactVal(e.detail.value)}
              />
              <Input
                className={styles.applyInput}
                value={applyContactNote}
                maxlength={30}
                placeholder='验证备注（选填，如：轻行搭子拼车）'
                onInput={(e) => setApplyContactNote(e.detail.value)}
              />
            </View>

            <View className={styles.applyHintRow}>
              <Icon name='shield' size={22} color='#8B857A' />
              <Text className={styles.applyHintText}>
                提交时将请求一次消息提醒授权，用于第一时间通知你审核结果。
              </Text>
            </View>

            <View className={styles.sheetFooter}>
              <Button
                type='primary'
                size='lg'
                block
                loading={actionLoading}
                onClick={submitApply}
              >
                提交申请
              </Button>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default SquarePage;
