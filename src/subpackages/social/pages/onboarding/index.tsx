import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import classnames from 'classnames';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import { callFunction } from '@/services/cloud';
import { useUserStore } from '@/stores/user';
import type { SleepStyle, TravelPace, TravelProfile, User, UserIdentity } from '@/types';
import {
  findCampusByName,
  formatSchoolDisplay,
  searchCampuses,
  type CampusEntry
} from '@/utils/campusDict';
import {
  BUDGET_LEVELS,
  CAMPUS_HOT_CITIES,
  INTEREST_TAGS,
  MIN_INTEREST_TAGS,
  normalizeBudgetLevel
} from '@/utils/constants';
import { SLEEP_STYLE_LABELS } from '@/utils/matchScore';
import styles from './index.module.scss';

type OnboardingStep = 1 | 2 | 3;

const STEP_META: { step: OnboardingStep; title: string; subtitle: string }[] = [
  { step: 1, title: '身份选择', subtitle: '选择你的出行圈层与专属模板' },
  { step: 2, title: '背景名片', subtitle: '完善基础信息，让同频搭子一眼认出你' },
  { step: 3, title: '兴趣口味', subtitle: '挑几个偏爱的旅行风格，解锁精准推荐' }
];

const STUDENT_GRADES = ['大一', '大二', '大三', '大四', '硕士', '博士'];
const PUBLIC_ROLES = ['职场人', '自由职业', '创业者', '间隔年', '旅行爱好者'];
const MBTI_PRESETS = ['INFP', 'ENFP', 'INTJ', 'INFJ', 'ESTP', 'ISFJ'];

const SLEEP_OPTIONS: { value: SleepStyle; label: string }[] = [
  { value: 'early', label: SLEEP_STYLE_LABELS.early },
  { value: 'balanced', label: SLEEP_STYLE_LABELS.balanced },
  { value: 'late', label: SLEEP_STYLE_LABELS.late }
];

const PACE_OPTIONS: { value: TravelPace; label: string }[] = [
  { value: 'relaxed', label: '轻松' },
  { value: 'moderate', label: '适中' },
  { value: 'intense', label: '紧凑' }
];

const DEFAULT_STUDENT_BUDGET = BUDGET_LEVELS[1].label; // 学生穷游
const DEFAULT_PUBLIC_BUDGET = BUDGET_LEVELS[2].label; // 经济穷游

const OnboardingPage: React.FC = () => {
  const router = useRouter();
  const isFromProfile = router.params.from === 'profile';

  const { user, interestTags: storeTags, ensureLogin, updateSocialProfile, saveTags, setTravelProfile } =
    useUserStore();

  const [step, setStep] = useState<OnboardingStep>(1);
  const [identity, setIdentity] = useState<UserIdentity>('student');
  const [university, setUniversity] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [autoLinkedCity, setAutoLinkedCity] = useState('');
  const [showCampusList, setShowCampusList] = useState(false);
  const [showCityEditor, setShowCityEditor] = useState(false);
  const [gradeOrRole, setGradeOrRole] = useState('');
  const [sleepStyle, setSleepStyle] = useState<SleepStyle>('balanced');
  const [budgetLevel, setBudgetLevel] = useState<string>(DEFAULT_STUDENT_BUDGET);
  const [pace, setPace] = useState<TravelPace>('moderate');
  const [mbti, setMbti] = useState('');
  const [hideSchoolFull, setHideSchoolFull] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const [skipping, setSkipping] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const hydratedRef = useRef(false);
  const budgetTouchedRef = useRef(false);

  const hydrateFromUser = (u: User, fallbackTags: string[]) => {
    const resolvedIdentity: UserIdentity = u.identity === 'public' ? 'public' : 'student';
    setIdentity(resolvedIdentity);

    const sp = u.socialProfile;
    const uni = sp?.university || '';
    const city = sp?.homeCity || u.travelProfile?.campusCity || '';
    setUniversity(uni);
    setHomeCity(city);

    const matched = uni ? findCampusByName(uni) : null;
    if (matched && (!city || city === matched.city)) {
      setAutoLinkedCity(matched.city);
    } else {
      setAutoLinkedCity('');
    }

    setGradeOrRole(sp?.gradeOrRole || '');
    setSleepStyle(sp?.sleepStyle || 'balanced');
    setMbti((sp?.mbti || '').toUpperCase());
    setHideSchoolFull(Boolean(u.privacy?.hideSchoolFull));

    const defaultBudget =
      resolvedIdentity === 'student' ? DEFAULT_STUDENT_BUDGET : DEFAULT_PUBLIC_BUDGET;
    if (u.travelProfile?.budgetLevel) {
      setBudgetLevel(normalizeBudgetLevel(u.travelProfile.budgetLevel, defaultBudget));
      budgetTouchedRef.current = true;
    } else {
      setBudgetLevel(defaultBudget);
    }
    if (u.travelProfile?.pace) {
      setPace(u.travelProfile.pace);
    }

    const tags = u.interestTags && u.interestTags.length > 0 ? u.interestTags : fallbackTags;
    setSelectedTags([...tags]);
  };

  useEffect(() => {
    let active = true;
    if (user && !hydratedRef.current) {
      hydratedRef.current = true;
      hydrateFromUser(user, storeTags);
    }
    ensureLogin()
      .then((u) => {
        if (!active) return;
        if (!hydratedRef.current) {
          hydratedRef.current = true;
          hydrateFromUser(u, useUserStore.getState().interestTags);
        }
      })
      .catch((err) => {
        console.error('[onboarding] 获取登录态失败:', err);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const campusCandidates = useMemo(() => searchCampuses(university, 8), [university]);

  const isExactMatchedSchool = useMemo(() => {
    const clean = university.trim();
    if (!clean) return false;
    const found = findCampusByName(clean);
    return Boolean(found && found.name === clean);
  }, [university]);

  const showUnmatchedFallback =
    identity === 'student' && university.trim().length > 0 && campusCandidates.length === 0;

  const schoolPreviewText = useMemo(
    () => formatSchoolDisplay(university, homeCity, hideSchoolFull),
    [university, homeCity, hideSchoolFull]
  );

  const onSelectIdentity = (next: UserIdentity) => {
    setIdentity(next);
    setGradeOrRole('');
    if (!budgetTouchedRef.current) {
      setBudgetLevel(next === 'student' ? DEFAULT_STUDENT_BUDGET : DEFAULT_PUBLIC_BUDGET);
    }
  };

  const onUniversityInput = (val: string) => {
    setUniversity(val);
    setShowCampusList(true);
    const trimmed = val.trim();
    const exact = trimmed ? findCampusByName(trimmed) : null;
    if (exact && exact.name === trimmed) {
      setHomeCity(exact.city);
      setAutoLinkedCity(exact.city);
    } else {
      setAutoLinkedCity('');
    }
  };

  const onPickCampus = (entry: CampusEntry) => {
    setUniversity(entry.name);
    setHomeCity(entry.city);
    setAutoLinkedCity(entry.city);
    setShowCampusList(false);
    setShowCityEditor(false);
  };

  const onToggleTag = (label: string) => {
    setSelectedTags((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };

  const onSkip = async () => {
    if (skipping || submitting) return;
    setSkipping(true);
    try {
      await updateSocialProfile({
        identity: user?.identity || 'public',
        onboardingDone: true
      });
      if (Taro.getCurrentPages().length > 1) {
        Taro.navigateBack();
      } else {
        Taro.switchTab({ url: '/pages/index/index' });
      }
    } catch (err) {
      console.error('[onboarding] 跳过引导失败:', err);
      Taro.showToast({ title: '暂存失败，请稍后重试', icon: 'none' });
    } finally {
      setSkipping(false);
    }
  };

  const persistOnboarding = async (target: 'recommend' | 'home') => {
    if (submitting || skipping) return;
    if (selectedTags.length < MIN_INTEREST_TAGS) {
      Taro.showToast({
        title: `请至少选择 ${MIN_INTEREST_TAGS} 个兴趣标签`,
        icon: 'none'
      });
      return;
    }

    setSubmitting(true);
    try {
      const cleanUni = identity === 'student' ? university.trim() : '';
      const cleanCity = homeCity.trim();
      const cleanRole = gradeOrRole.trim();
      const cleanMbti = mbti.trim().toUpperCase();

      await updateSocialProfile({
        identity,
        onboardingDone: true,
        socialProfile: {
          university: cleanUni || undefined,
          homeCity: cleanCity || undefined,
          gradeOrRole: cleanRole || undefined,
          sleepStyle,
          mbti: cleanMbti || undefined
        },
        privacy: {
          hideSchoolFull: identity === 'student' ? hideSchoolFull : false,
          teammatesOnly: user?.privacy?.teammatesOnly ?? false
        }
      });

      await saveTags(selectedTags);

      const prevCompanion = user?.travelProfile?.companion;
      const sanitizedCompanion =
        identity === 'public' && (prevCompanion === 'roommates' || prevCompanion === 'club')
          ? undefined
          : prevCompanion;
      const nextTravelProfile: TravelProfile = {
        ...(user?.travelProfile || {}),
        pace,
        budgetLevel,
        travelStyle: user?.travelProfile?.travelStyle || 'car_free',
        ...(sanitizedCompanion ? { companion: sanitizedCompanion } : {}),
        campusCity: cleanCity || user?.travelProfile?.campusCity || '',
        hasStudentId: identity === 'student',
        dormCurfew:
          identity === 'public' ? 'none' : user?.travelProfile?.dormCurfew || '23:00',
        dietary: user?.travelProfile?.dietary || [],
        avoid: user?.travelProfile?.avoid || [],
        updatedAt: new Date().toISOString()
      };
      if (identity === 'public' && !sanitizedCompanion && 'companion' in nextTravelProfile) {
        delete nextTravelProfile.companion;
      }

      try {
        await callFunction<User>('login', {
          action: 'updateTravelProfile',
          payload: nextTravelProfile
        });
        setTravelProfile(nextTravelProfile);
      } catch (err) {
        console.warn('[onboarding] 同步 travelProfile 失败:', err);
      }

      if (isFromProfile) {
        Taro.showToast({ title: '名片已更新', icon: 'success' });
        setTimeout(() => {
          if (Taro.getCurrentPages().length > 1) {
            Taro.navigateBack();
          } else {
            Taro.switchTab({ url: '/pages/profile/profile' });
          }
        }, 500);
        return;
      }

      if (target === 'home') {
        Taro.switchTab({ url: '/pages/index/index' });
      } else {
        Taro.redirectTo({
          url: `/pages/recommend/result?tags=${encodeURIComponent(selectedTags.join(','))}`
        });
      }
    } catch (err: any) {
      console.error('[onboarding] 保存出行档案失败:', err);
      Taro.showToast({ title: err?.message || '保存失败，请重试', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  const currentMeta = STEP_META[step - 1];
  const progressWidth = `${((step / 3) * 100).toFixed(2)}%`;

  return (
    <View className={styles.page}>
      {/* 顶部步骤指示条与渐变进度条 */}
      <View className={styles.stepHeader}>
        <View className={styles.stepTopRow}>
          <View className={styles.stepList}>
            {STEP_META.map((item) => {
              const isActive = item.step === step;
              const isDone = item.step < step;
              return (
                <View
                  key={item.step}
                  className={classnames(
                    styles.stepChip,
                    isActive && styles.stepChipActive,
                    isDone && styles.stepChipDone
                  )}
                  onClick={() => {
                    if (item.step < step) setStep(item.step);
                  }}
                >
                  <View
                    className={classnames(
                      styles.stepDot,
                      isActive && styles.stepDotActive,
                      isDone && styles.stepDotDone
                    )}
                  >
                    {isDone ? (
                      <Icon name='check' size={20} color='#FFFFFF' />
                    ) : (
                      <Text
                        className={classnames(
                          styles.stepNum,
                          isActive && styles.stepNumActive
                        )}
                      >
                        {item.step}
                      </Text>
                    )}
                  </View>
                  <Text
                    className={classnames(
                      styles.stepChipText,
                      isActive && styles.stepChipTextActive
                    )}
                  >
                    {item.title}
                  </Text>
                </View>
              );
            })}
          </View>
          <Text className={styles.stepCounter}>{step} / 3</Text>
        </View>

        <View className={styles.progressTrack}>
          <View className={styles.progressFill} style={{ width: progressWidth }} />
        </View>

        <View className={styles.heroTitleBlock}>
          <Text className={styles.heroTitle}>{currentMeta.title}</Text>
          <Text className={styles.heroSub}>{currentMeta.subtitle}</Text>
        </View>
      </View>

      {/* 第 1 步：身份选择 */}
      {step === 1 && (
        <View className={styles.stepBody}>
          <View
            className={classnames(
              styles.identityCard,
              identity === 'student' && styles.identityCardActive
            )}
            onClick={() => onSelectIdentity('student')}
          >
            <View className={styles.identityCardRow}>
              <View
                className={classnames(
                  styles.identityIconBox,
                  identity === 'student' && styles.identityIconBoxActive
                )}
              >
                <Icon
                  name='graduation'
                  size={44}
                  color={identity === 'student' ? '#FFFFFF' : '#2E4B3F'}
                />
              </View>
              <View className={styles.identityContent}>
                <View className={styles.identityTitleRow}>
                  <Text className={styles.identityTitle}>高校学生</Text>
                  {identity === 'student' && (
                    <View className={styles.identitySelectedPill}>
                      <Icon name='check' size={20} color='#2E4B3F' />
                      <Text className={styles.identitySelectedText}>已选</Text>
                    </View>
                  )}
                </View>
                <Text className={styles.identitySub}>
                  校内圈拼车拼房 · 校园模板 · 学生证优惠
                </Text>
              </View>
            </View>
          </View>

          <View
            className={classnames(
              styles.identityCard,
              identity === 'public' && styles.identityCardActive
            )}
            onClick={() => onSelectIdentity('public')}
          >
            <View className={styles.identityCardRow}>
              <View
                className={classnames(
                  styles.identityIconBox,
                  identity === 'public' && styles.identityIconBoxActive
                )}
              >
                <Icon
                  name='briefcase'
                  size={44}
                  color={identity === 'public' ? '#FFFFFF' : '#2E4B3F'}
                />
              </View>
              <View className={styles.identityContent}>
                <View className={styles.identityTitleRow}>
                  <Text className={styles.identityTitle}>社会出行</Text>
                  {identity === 'public' && (
                    <View className={styles.identitySelectedPill}>
                      <Icon name='check' size={20} color='#2E4B3F' />
                      <Text className={styles.identitySelectedText}>已选</Text>
                    </View>
                  )}
                </View>
                <Text className={styles.identitySub}>
                  社会圈同频搭子 · 通用行程灵感 · 自由结伴
                </Text>
              </View>
            </View>
          </View>

          <View className={styles.noteBanner}>
            <Icon name='shield' size={26} color='#B98E5F' />
            <Text className={styles.noteBannerText}>
              身份仅用于匹配同频圈层与出行模板，随时可在「我的」页调整。
            </Text>
          </View>
        </View>
      )}

      {/* 第 2 步：背景名片 */}
      {step === 2 && (
        <View className={styles.stepBody}>
          {identity === 'student' ? (
            <>
              {/* 高校检索与自动城市关联 */}
              <View className={styles.card}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>所在高校</Text>
                  <Text className={styles.sectionOptional}>选填</Text>
                </View>

                <View className={styles.searchBox}>
                  <Icon name='search' size={28} color='#8B857A' />
                  <Input
                    className={styles.searchInput}
                    value={university}
                    placeholder='搜索校名、简称或城市（如：南大 / 北邮 / 南京）'
                    placeholderClass={styles.placeholder}
                    onFocus={() => setShowCampusList(true)}
                    onInput={(e) => onUniversityInput(e.detail.value)}
                  />
                  {university.length > 0 && (
                    <View
                      className={styles.clearBtn}
                      onClick={() => {
                        setUniversity('');
                        setAutoLinkedCity('');
                        setShowCampusList(true);
                      }}
                    >
                      <Icon name='close' size={24} color='#8B857A' />
                    </View>
                  )}
                </View>

                {autoLinkedCity && (
                  <View className={styles.autoCityRow}>
                    <View className={styles.autoCityPill}>
                      <Icon name='pin' size={22} color='#2E4B3F' />
                      <Text className={styles.autoCityText}>
                        已自动关联城市：{autoLinkedCity}
                      </Text>
                    </View>
                    <View
                      className={styles.inlineEditBtn}
                      onClick={() => setShowCityEditor((prev) => !prev)}
                    >
                      <Text className={styles.inlineEditText}>
                        {showCityEditor ? '收起' : '修改'}
                      </Text>
                    </View>
                  </View>
                )}

                {/* 内联联想候选列表卡 */}
                {showCampusList && !isExactMatchedSchool && campusCandidates.length > 0 && (
                  <View className={styles.suggestCard}>
                    {campusCandidates.map((entry) => (
                      <View
                        key={entry.name}
                        className={styles.suggestItem}
                        onClick={() => onPickCampus(entry)}
                      >
                        <View className={styles.suggestMain}>
                          <Text className={styles.suggestName}>{entry.name}</Text>
                          <Text className={styles.suggestMeta}>
                            {entry.city} · {entry.district}
                          </Text>
                        </View>
                        <Icon name='chevron-right' size={24} color='#B0A89A' />
                      </View>
                    ))}
                  </View>
                )}

                {/* 无匹配时的自定义兜底提示 */}
                {showUnmatchedFallback && (
                  <View className={styles.fallbackNotice}>
                    <Text className={styles.fallbackText}>
                      未在高校库中找到，将保留「{university.trim()}」作为自定义学校
                    </Text>
                  </View>
                )}

                {/* 城市补充或手动修改区 */}
                {(showUnmatchedFallback || showCityEditor || !autoLinkedCity) && (
                  <View className={styles.citySubBlock}>
                    <Text className={styles.subLabel}>所在 / 出发城市</Text>
                    <View className={styles.inputBox}>
                      <Input
                        className={styles.input}
                        value={homeCity}
                        placeholder='输入所在城市（如：南京、成都）'
                        placeholderClass={styles.placeholder}
                        maxlength={16}
                        onInput={(e) => setHomeCity(e.detail.value)}
                      />
                    </View>
                    <View className={styles.pillWrap}>
                      {CAMPUS_HOT_CITIES.map((city) => {
                        const active = homeCity.trim() === city;
                        return (
                          <View
                            key={city}
                            className={classnames(styles.pill, active && styles.pillActive)}
                            onClick={() => setHomeCity(active ? '' : city)}
                          >
                            <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                              {city}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                )}
              </View>

              {/* 年级 / 阶段 + 作息 + 预算 + MBTI */}
              <View className={styles.card}>
                <View className={styles.fieldBlock}>
                  <View className={styles.sectionHead}>
                    <Text className={styles.sectionTitle}>年级 / 阶段</Text>
                    <Text className={styles.sectionOptional}>可选</Text>
                  </View>
                  <View className={styles.pillWrap}>
                    {STUDENT_GRADES.map((grade) => {
                      const active = gradeOrRole === grade;
                      return (
                        <View
                          key={grade}
                          className={classnames(styles.pill, active && styles.pillActive)}
                          onClick={() => setGradeOrRole(active ? '' : grade)}
                        >
                          <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                            {grade}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>

                <View className={styles.fieldBlock}>
                  <View className={styles.sectionHead}>
                    <Text className={styles.sectionTitle}>作息习惯</Text>
                    <Text className={styles.sectionOptional}>用于搭子契合度</Text>
                  </View>
                  <View className={styles.pillRowThree}>
                    {SLEEP_OPTIONS.map((opt) => {
                      const active = sleepStyle === opt.value;
                      return (
                        <View
                          key={opt.value}
                          className={classnames(styles.pillThree, active && styles.pillActive)}
                          onClick={() => setSleepStyle(opt.value)}
                        >
                          <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                            {opt.label}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>

                <View className={styles.fieldBlock}>
                  <View className={styles.sectionHead}>
                    <Text className={styles.sectionTitle}>日常预算档位</Text>
                  </View>
                  <View className={styles.budgetGrid}>
                    {BUDGET_LEVELS.map((item) => {
                      const active = budgetLevel === item.label;
                      return (
                        <View
                          key={item.label}
                          className={classnames(styles.budgetCard, active && styles.budgetCardActive)}
                          onClick={() => {
                            budgetTouchedRef.current = true;
                            setBudgetLevel(item.label);
                          }}
                        >
                          <Text
                            className={classnames(
                              styles.budgetLabel,
                              active && styles.budgetLabelActive
                            )}
                          >
                            {item.label}
                          </Text>
                          <Text
                            className={classnames(
                              styles.budgetDesc,
                              active && styles.budgetDescActive
                            )}
                          >
                            {item.desc}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>

                <View className={styles.fieldBlockLast}>
                  <View className={styles.sectionHead}>
                    <Text className={styles.sectionTitle}>MBTI 性格</Text>
                    <Text className={styles.sectionOptional}>可选</Text>
                  </View>
                  <View className={styles.inputBox}>
                    <Input
                      className={styles.input}
                      value={mbti}
                      maxlength={4}
                      placeholder='输入 4 位字母，如 INFP'
                      placeholderClass={styles.placeholder}
                      onInput={(e) => setMbti(e.detail.value.toUpperCase())}
                    />
                  </View>
                  <View className={styles.pillWrap}>
                    {MBTI_PRESETS.map((code) => {
                      const active = mbti.trim().toUpperCase() === code;
                      return (
                        <View
                          key={code}
                          className={classnames(styles.pill, active && styles.pillActive)}
                          onClick={() => setMbti(active ? '' : code)}
                        >
                          <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                            {code}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </View>

              {/* 自定义 UI Kit 隐私开关卡 */}
              <View className={styles.card}>
                <View
                  className={styles.switchRow}
                  onClick={() => setHideSchoolFull((prev) => !prev)}
                >
                  <View className={styles.switchInfo}>
                    <Text className={styles.switchTitle}>对外隐藏学校全称</Text>
                    <Text className={styles.switchSub}>
                      开启后仅按「城市+高校」脱敏展示，保护个人隐私
                    </Text>
                  </View>
                  <View
                    className={classnames(
                      styles.switchTrack,
                      hideSchoolFull && styles.switchTrackOn
                    )}
                  >
                    <View
                      className={classnames(
                        styles.switchThumb,
                        hideSchoolFull && styles.switchThumbOn
                      )}
                    />
                  </View>
                </View>

                <View className={styles.previewBox}>
                  <Text className={styles.previewLabel}>对外展示预览</Text>
                  <Text className={styles.previewValue}>
                    {schoolPreviewText || '未填写学校（不对外展示）'}
                  </Text>
                </View>
              </View>
            </>
          ) : (
            /* 社会出行名片 */
            <View className={styles.card}>
              <View className={styles.fieldBlock}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>常住城市</Text>
                  <Text className={styles.sectionOptional}>用于同城搭子推荐</Text>
                </View>
                <View className={styles.inputBox}>
                  <Input
                    className={styles.input}
                    value={homeCity}
                    maxlength={16}
                    placeholder='输入常住城市（如：上海、成都）'
                    placeholderClass={styles.placeholder}
                    onInput={(e) => setHomeCity(e.detail.value)}
                  />
                </View>
                <View className={styles.pillWrap}>
                  {CAMPUS_HOT_CITIES.map((city) => {
                    const active = homeCity.trim() === city;
                    return (
                      <View
                        key={city}
                        className={classnames(styles.pill, active && styles.pillActive)}
                        onClick={() => setHomeCity(active ? '' : city)}
                      >
                        <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                          {city}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className={styles.fieldBlock}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>身份描述</Text>
                  <Text className={styles.sectionOptional}>可选</Text>
                </View>
                <View className={styles.pillWrap}>
                  {PUBLIC_ROLES.map((role) => {
                    const active = gradeOrRole === role;
                    return (
                      <View
                        key={role}
                        className={classnames(styles.pill, active && styles.pillActive)}
                        onClick={() => setGradeOrRole(active ? '' : role)}
                      >
                        <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                          {role}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className={styles.fieldBlock}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>作息习惯</Text>
                  <Text className={styles.sectionOptional}>用于搭子契合度</Text>
                </View>
                <View className={styles.pillRowThree}>
                  {SLEEP_OPTIONS.map((opt) => {
                    const active = sleepStyle === opt.value;
                    return (
                      <View
                        key={opt.value}
                        className={classnames(styles.pillThree, active && styles.pillActive)}
                        onClick={() => setSleepStyle(opt.value)}
                      >
                        <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                          {opt.label}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className={styles.fieldBlock}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>日常预算档位</Text>
                </View>
                <View className={styles.budgetGrid}>
                  {BUDGET_LEVELS.map((item) => {
                    const active = budgetLevel === item.label;
                    return (
                      <View
                        key={item.label}
                        className={classnames(styles.budgetCard, active && styles.budgetCardActive)}
                        onClick={() => {
                          budgetTouchedRef.current = true;
                          setBudgetLevel(item.label);
                        }}
                      >
                        <Text
                          className={classnames(
                            styles.budgetLabel,
                            active && styles.budgetLabelActive
                          )}
                        >
                          {item.label}
                        </Text>
                        <Text
                          className={classnames(
                            styles.budgetDesc,
                            active && styles.budgetDescActive
                          )}
                        >
                          {item.desc}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className={styles.fieldBlock}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>出行节奏</Text>
                </View>
                <View className={styles.pillRowThree}>
                  {PACE_OPTIONS.map((opt) => {
                    const active = pace === opt.value;
                    return (
                      <View
                        key={opt.value}
                        className={classnames(styles.pillThree, active && styles.pillActive)}
                        onClick={() => setPace(opt.value)}
                      >
                        <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                          {opt.label}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className={styles.fieldBlockLast}>
                <View className={styles.sectionHead}>
                  <Text className={styles.sectionTitle}>MBTI 性格</Text>
                  <Text className={styles.sectionOptional}>可选</Text>
                </View>
                <View className={styles.inputBox}>
                  <Input
                    className={styles.input}
                    value={mbti}
                    maxlength={4}
                    placeholder='输入 4 位字母，如 ENFP'
                    placeholderClass={styles.placeholder}
                    onInput={(e) => setMbti(e.detail.value.toUpperCase())}
                  />
                </View>
                <View className={styles.pillWrap}>
                  {MBTI_PRESETS.map((code) => {
                    const active = mbti.trim().toUpperCase() === code;
                    return (
                      <View
                        key={code}
                        className={classnames(styles.pill, active && styles.pillActive)}
                        onClick={() => setMbti(active ? '' : code)}
                      >
                        <Text className={classnames(styles.pillText, active && styles.pillTextActive)}>
                          {code}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            </View>
          )}
        </View>
      )}

      {/* 第 3 步：兴趣冷启动 */}
      {step === 3 && (
        <View className={styles.stepBody}>
          <View className={styles.card}>
            <View className={styles.tagCountRow}>
              <Text className={styles.tagCountText}>
                已选{' '}
                <Text className={styles.tagCountNum}>{selectedTags.length}</Text> 个（建议至少{' '}
                {MIN_INTEREST_TAGS} 个）
              </Text>
              {selectedTags.length < MIN_INTEREST_TAGS && (
                <Text className={styles.tagCountHint}>
                  还差 {MIN_INTEREST_TAGS - selectedTags.length} 个
                </Text>
              )}
            </View>

            <View className={styles.chipGrid}>
              {INTEREST_TAGS.map((tag) => (
                <Tag
                  key={tag.label}
                  label={tag.label}
                  icon={tag.icon}
                  block
                  selected={selectedTags.includes(tag.label)}
                  onClick={() => onToggleTag(tag.label)}
                />
              ))}
            </View>
          </View>
        </View>
      )}

      {/* 底部固定操作栏 */}
      <View className={styles.onboardingFooter}>
        {step === 1 && (
          <View className={styles.footerStack}>
            <Button type='primary' size='lg' block onClick={() => setStep(2)}>
              下一步
            </Button>
            <Button
              type='secondary'
              size='md'
              block
              loading={skipping}
              disabled={skipping}
              onClick={onSkip}
            >
              暂不设置，先逛逛
            </Button>
          </View>
        )}

        {step === 2 && (
          <View className={styles.footerRow}>
            <View className={styles.footerColSm}>
              <Button type='secondary' size='lg' block onClick={() => setStep(1)}>
                上一步
              </Button>
            </View>
            <View className={styles.footerColLg}>
              <Button type='primary' size='lg' block onClick={() => setStep(3)}>
                下一步
              </Button>
            </View>
          </View>
        )}

        {step === 3 && (
          <View className={styles.footerStack}>
            <View className={styles.footerRow}>
              <View className={styles.footerColSm}>
                <Button
                  type='secondary'
                  size='lg'
                  block
                  disabled={submitting}
                  onClick={() => setStep(2)}
                >
                  上一步
                </Button>
              </View>
              <View className={styles.footerColLg}>
                <Button
                  type='primary'
                  size='lg'
                  block
                  icon='sparkles'
                  loading={submitting}
                  disabled={submitting}
                  onClick={() => persistOnboarding('recommend')}
                >
                  {isFromProfile ? '保存名片' : '完成并看推荐'}
                </Button>
              </View>
            </View>
            {!isFromProfile && (
              <Button
                type='secondary'
                size='md'
                block
                disabled={submitting}
                onClick={() => persistOnboarding('home')}
              >
                保存并回到首页
              </Button>
            )}
          </View>
        )}
      </View>
    </View>
  );
};

export default OnboardingPage;
