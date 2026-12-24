import React, { useEffect, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import classnames from 'classnames';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';
import { squareApi } from '@/services/square';
import { requestSubscribes } from '@/utils/subscribe';
import { useUserStore } from '@/stores/user';
import type {
  ContactChannel,
  CreateRecruitPayload,
  RecruitCategory,
  RecruitScope,
  RoomGenderRule
} from '@/types';
import styles from './index.module.scss';

const CONTACT_CHANNEL_OPTIONS: { value: ContactChannel; label: string; placeholder: string }[] = [
  { value: 'wechat', label: '微信', placeholder: '微信号（审核通过后对方可见）' },
  { value: 'qq', label: 'QQ', placeholder: 'QQ 号（审核通过后对方可见）' },
  { value: 'email', label: '邮箱', placeholder: '联系邮箱（审核通过后对方可见）' }
];

const CATEGORY_OPTIONS: SegmentedOption<RecruitCategory>[] = [
  { value: 'carpool', label: '拼车出行', icon: 'car' },
  { value: 'room', label: '结伴拼房', icon: 'hotel' },
  { value: 'trip', label: '旅游招伴', icon: 'compass' }
];

const ROOM_GENDER_OPTIONS: {
  value: RoomGenderRule;
  label: string;
  studentOnly?: boolean;
}[] = [
  { value: 'same_gender', label: '仅限同性' },
  { value: 'campus_same_gender', label: '同校同性', studentOnly: true },
  { value: 'any', label: '不限/异性' }
];

const HABIT_OPTIONS = [
  '不抽烟',
  '23:30 熄灯安静',
  '不打呼噜',
  'AA 透明',
  '互拍不敷衍',
  '准点不鸽'
];

const MIN_SPOTS = 1;
const MAX_SPOTS = 6;

const PublishRecruitPage: React.FC = () => {
  const router = useRouter();
  const routeScope: RecruitScope | undefined =
    router.params.scope === 'public'
      ? 'public'
      : router.params.scope === 'campus'
      ? 'campus'
      : undefined;
  const tripIdParam = router.params.tripId ? decodeURIComponent(router.params.tripId) : '';

  const user = useUserStore((s) => s.user);
  const ensureLogin = useUserStore((s) => s.ensureLogin);

  const [authReady, setAuthReady] = useState<boolean>(Boolean(user));
  const [scope, setScope] = useState<RecruitScope>(routeScope || 'campus');
  const [category, setCategory] = useState<RecruitCategory>('carpool');
  const [title, setTitle] = useState('');
  const [routeText, setRouteText] = useState('');
  const [dateText, setDateText] = useState('');
  const [needSpots, setNeedSpots] = useState<number>(2);
  const [budgetText, setBudgetText] = useState('');
  const [roomGenderRule, setRoomGenderRule] = useState<RoomGenderRule>('same_gender');
  const [habitTags, setHabitTags] = useState<string[]>([]);
  const [contactChannel, setContactChannel] = useState<ContactChannel>('wechat');
  const [contactValue, setContactValue] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [safetyAgreed, setSafetyAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    ensureLogin()
      .then((u) => {
        if (!active) return;
        if (u?.identity !== 'student') {
          setScope('public');
        } else if (routeScope) {
          setScope(routeScope);
        }
      })
      .catch((err) => {
        console.error('[publish] 获取登录态失败:', err);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isStudent = user?.identity === 'student';
  const targetScope: RecruitScope = isStudent ? scope : 'public';
  const effectiveRoomRule: RoomGenderRule =
    !isStudent && roomGenderRule === 'campus_same_gender' ? 'same_gender' : roomGenderRule;

  const visibleRoomOptions = ROOM_GENDER_OPTIONS.filter(
    (opt) => !opt.studentOnly || isStudent
  );

  const onStepSpots = (delta: number) => {
    setNeedSpots((prev) => Math.max(MIN_SPOTS, Math.min(MAX_SPOTS, prev + delta)));
  };

  const toggleHabit = (tag: string) => {
    setHabitTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const onSubmit = async () => {
    if (submitting) return;

    const cleanTitle = title.trim();
    const cleanRoute = routeText.trim();
    const cleanDate = dateText.trim();
    const cleanBudget = budgetText.trim();

    if (cleanTitle.length < 2 || cleanTitle.length > 40) {
      Taro.showToast({ title: '请输入 2-40 字招募标题', icon: 'none' });
      return;
    }
    if (cleanRoute.length < 2 || cleanRoute.length > 60) {
      Taro.showToast({ title: '请输入 2-60 字起止路线或目的地', icon: 'none' });
      return;
    }
    if (cleanDate.length < 2 || cleanDate.length > 30) {
      Taro.showToast({ title: '请输入 2-30 字出发日期与时段', icon: 'none' });
      return;
    }
    if (!safetyAgreed) {
      Taro.showToast({ title: '请先勾选并同意安全须知协议', icon: 'none' });
      return;
    }
    const cleanContactVal = contactValue.trim();
    const cleanContactNote = contactNote.trim();
    if (cleanContactVal && cleanContactVal.length < 2) {
      Taro.showToast({ title: '联系方式至少需要 2 个字符', icon: 'none' });
      return;
    }

    const payload: CreateRecruitPayload = {
      scope: targetScope,
      category,
      title: cleanTitle,
      routeText: cleanRoute,
      dateText: cleanDate,
      needSpots,
      habitTags,
      safetyAgreed: true
    };
    if (cleanBudget) {
      payload.budgetText = cleanBudget;
    }
    if (category === 'room') {
      payload.roomGenderRule = effectiveRoomRule;
    }
    if (tripIdParam) {
      payload.tripId = tripIdParam;
    }
    if (cleanContactVal) {
      payload.authorContact = {
        channel: contactChannel,
        value: cleanContactVal,
        ...(cleanContactNote ? { note: cleanContactNote } : {})
      };
    }

    // 微信订阅消息授权必须在用户点击手势内同步 await（模板未配/拒收均静默放行，不阻断发布）
    await requestSubscribes(['tripRemind']);

    setSubmitting(true);
    try {
      await squareApi.create(payload);
      if (cleanContactVal) {
        try {
          Taro.setStorageSync('square_last_contact', {
            channel: contactChannel,
            value: cleanContactVal,
            note: cleanContactNote
          });
        } catch {
          // 忽略本地缓存失败
        }
      }
      Taro.showToast({
        title: `已发布至${targetScope === 'campus' ? '校内圈' : '社会圈'}`,
        icon: 'success'
      });
      setTimeout(() => {
        if (Taro.getCurrentPages().length > 1) {
          Taro.navigateBack();
        } else {
          Taro.redirectTo({
            url: `/subpackages/social/pages/square/index?scope=${targetScope}`
          });
        }
      }, 600);
    } catch (err: any) {
      console.error('[publish] 发布招募失败:', err);
      Taro.showToast({
        title: err?.message || '发布失败，请稍后重试',
        icon: 'none'
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className={styles.page}>
      <View className={styles.topSection}>
        {isStudent ? (
          <View className={styles.scopeRow}>
            <View
              className={classnames(
                styles.scopePill,
                targetScope === 'campus' && styles.scopePillActive
              )}
              onClick={() => setScope('campus')}
            >
              <Icon
                name='graduation'
                size={26}
                color={targetScope === 'campus' ? '#FFFFFF' : '#2E4B3F'}
              />
              <Text
                className={classnames(
                  styles.scopeText,
                  targetScope === 'campus' && styles.scopeTextActive
                )}
              >
                校内圈（同校/高校优先）
              </Text>
            </View>

            <View
              className={classnames(
                styles.scopePill,
                targetScope === 'public' && styles.scopePillActive
              )}
              onClick={() => setScope('public')}
            >
              <Icon
                name='briefcase'
                size={26}
                color={targetScope === 'public' ? '#FFFFFF' : '#2E4B3F'}
              />
              <Text
                className={classnames(
                  styles.scopeText,
                  targetScope === 'public' && styles.scopeTextActive
                )}
              >
                社会圈（同城优先）
              </Text>
            </View>
          </View>
        ) : (
          authReady && (
            <View className={styles.publicNotice}>
              <Icon name='briefcase' size={28} color='#8C6334' />
              <Text className={styles.publicNoticeText}>
                当前为大众身份，招募将发布至社会圈
              </Text>
            </View>
          )
        )}

        {tripIdParam && (
          <View className={styles.tripLinkPill}>
            <Icon name='link' size={24} color='#2E4B3F' />
            <Text className={styles.tripLinkText}>
              已关联同行行程，申请通过后将同步加入行程队伍
            </Text>
          </View>
        )}
      </View>

      <SegmentedControl
        className={styles.categorySegment}
        options={CATEGORY_OPTIONS}
        value={category}
        onChange={(next) => setCategory(next as RecruitCategory)}
      />

      <View className={styles.card}>
        <View className={styles.field}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>招募标题</Text>
            <Text className={styles.counter}>{title.length}/40</Text>
          </View>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              placeholderClass={styles.placeholder}
              value={title}
              maxlength={40}
              placeholder='如：周五南京南站拼车回仙林 / 周末大理结伴'
              onInput={(e) => setTitle(e.detail.value)}
            />
          </View>
        </View>

        <View className={styles.field}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>起止路线 / 目的地</Text>
            <Text className={styles.counter}>{routeText.length}/60</Text>
          </View>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              placeholderClass={styles.placeholder}
              value={routeText}
              maxlength={60}
              placeholder='如：南京南站 → 仙林大学城 / 成都 → 康定'
              onInput={(e) => setRouteText(e.detail.value)}
            />
          </View>
        </View>

        <View className={styles.field}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>出发日期与时段</Text>
            <Text className={styles.counter}>{dateText.length}/30</Text>
          </View>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              placeholderClass={styles.placeholder}
              value={dateText}
              maxlength={30}
              placeholder='如：本周五 18:30 / 10月2日-4日'
              onInput={(e) => setDateText(e.detail.value)}
            />
          </View>
        </View>

        <View className={styles.twoCol}>
          <View className={styles.colItem}>
            <Text className={styles.label}>招募人数</Text>
            <View className={styles.stepper}>
              <View
                className={classnames(
                  styles.stepBtn,
                  needSpots <= MIN_SPOTS && styles.stepBtnDisabled
                )}
                onClick={() => onStepSpots(-1)}
              >
                <Icon
                  name='minus'
                  size={26}
                  color={needSpots <= MIN_SPOTS ? '#B0A89A' : '#2E4B3F'}
                />
              </View>
              <Text className={styles.stepVal}>{needSpots} 人</Text>
              <View
                className={classnames(
                  styles.stepBtn,
                  needSpots >= MAX_SPOTS && styles.stepBtnDisabled
                )}
                onClick={() => onStepSpots(1)}
              >
                <Icon
                  name='plus'
                  size={26}
                  color={needSpots >= MAX_SPOTS ? '#B0A89A' : '#2E4B3F'}
                />
              </View>
            </View>
          </View>

          <View className={styles.colItem}>
            <Text className={styles.label}>预估 AA 预算</Text>
            <View className={styles.inputBox}>
              <Input
                className={styles.input}
                placeholderClass={styles.placeholder}
                value={budgetText}
                maxlength={30}
                placeholder='约 ¥35/人'
                onInput={(e) => setBudgetText(e.detail.value)}
              />
            </View>
          </View>
        </View>

        {category === 'room' && (
          <View className={styles.field}>
            <Text className={styles.label}>拼房性别要求</Text>
            <View className={styles.pillWrap}>
              {visibleRoomOptions.map((opt) => {
                const active = effectiveRoomRule === opt.value;
                return (
                  <View
                    key={opt.value}
                    className={classnames(
                      styles.choicePill,
                      active && styles.choicePillActive,
                      active && opt.value === 'any' && styles.choicePillWarn
                    )}
                    onClick={() => setRoomGenderRule(opt.value)}
                  >
                    <Text
                      className={classnames(
                        styles.choiceText,
                        active && styles.choiceTextActive,
                        active && opt.value === 'any' && styles.choiceTextWarn
                      )}
                    >
                      {opt.label}
                    </Text>
                  </View>
                );
              })}
            </View>

            {effectiveRoomRule === 'any' && (
              <View className={styles.safetyWarnBox}>
                <View className={styles.safetyWarnIcon}>
                  <Icon name='shield' size={30} color='#C25B4E' />
                </View>
                <Text className={styles.safetyWarnText}>
                  安全风险提示：选择「不限/异性」拼房存在较高隐私与人身安全风险，平台强烈建议优先选择「仅限同性」或预订独立房间，并开启行前报平安透明卡。
                </Text>
              </View>
            )}
          </View>
        )}

        <View className={styles.fieldLast}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>作息与同行习惯</Text>
            <Text className={styles.subHint}>可多选</Text>
          </View>
          <View className={styles.pillWrap}>
            {HABIT_OPTIONS.map((tag) => {
              const active = habitTags.includes(tag);
              return (
                <View
                  key={tag}
                  className={classnames(styles.habitPill, active && styles.habitPillActive)}
                  onClick={() => toggleHabit(tag)}
                >
                  <Text
                    className={classnames(
                      styles.habitText,
                      active && styles.habitTextActive
                    )}
                  >
                    {tag}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </View>

      {/* 隐私脱敏联系方式（审核通过后双方互见） */}
      <View className={styles.card}>
        <View className={styles.labelRow}>
          <Text className={styles.label}>联系方式（推荐填写）</Text>
          <Text className={styles.subHint}>通过审核后互见</Text>
        </View>
        <View className={styles.pillWrap}>
          {CONTACT_CHANNEL_OPTIONS.map((opt) => {
            const active = contactChannel === opt.value;
            return (
              <View
                key={opt.value}
                className={classnames(styles.choicePill, active && styles.choicePillActive)}
                onClick={() => setContactChannel(opt.value)}
              >
                <Text className={classnames(styles.choiceText, active && styles.choiceTextActive)}>
                  {opt.label}
                </Text>
              </View>
            );
          })}
        </View>
        <View className={styles.contactInputWrap}>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              placeholderClass={styles.placeholder}
              value={contactValue}
              maxlength={40}
              placeholder={
                CONTACT_CHANNEL_OPTIONS.find((x) => x.value === contactChannel)?.placeholder ||
                '请输入联系方式'
              }
              onInput={(e) => setContactValue(e.detail.value)}
            />
          </View>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              placeholderClass={styles.placeholder}
              value={contactNote}
              maxlength={30}
              placeholder='验证备注（选填，如：备注轻行搭子）'
              onInput={(e) => setContactNote(e.detail.value)}
            />
          </View>
        </View>
        <View className={styles.contactPrivacyHint}>
          <Icon name='shield' size={24} color='#8B857A' />
          <Text className={styles.contactPrivacyText}>
            广场列表完全隐藏联系方式，仅在你审核同意对方上车后互相解锁。发布时将申请一次消息提醒用于通知你审核新申请。
          </Text>
        </View>
      </View>

      <View
        className={classnames(styles.agreeRow, safetyAgreed && styles.agreeRowChecked)}
        onClick={() => setSafetyAgreed((v) => !v)}
      >
        <View
          className={classnames(styles.checkBox, safetyAgreed && styles.checkBoxActive)}
        >
          {safetyAgreed && <Icon name='check' size={24} color='#FFFFFF' />}
        </View>
        <Text className={styles.agreeText}>
          我已阅读并同意《校园/结伴出行安全须知与 AA 风险自担协议》
        </Text>
      </View>

      <View className={styles.publishFooter}>
        <Button type='accent' size='lg' block loading={submitting} onClick={onSubmit}>
          发布到搭子广场
        </Button>
      </View>
    </View>
  );
};

export default PublishRecruitPage;
