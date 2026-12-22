import React, { useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { BUDGET_LEVELS, BLINDBOX_EXCLUDES, CAMPUS_HOT_CITIES, normalizeBudgetLevel } from '@/utils/constants';
import { callFunction } from '@/services/cloud';
import { useUserStore } from '@/stores/user';
import type { TravelCompanion, TravelPace, TravelStyle, User } from '@/types';
import styles from './travel-profile.module.scss';

/** 饮食偏好约束：字数与数量上限（与云函数 login/updateTravelProfile 的清洗规则一致） */
const DIETARY_MAX_LEN = 12;
const DIETARY_MAX_COUNT = 10;
const CAMPUS_CITY_MAX_LEN = 12;
const DEFAULT_DORM_CURFEW = '23:00';

const PACE_OPTIONS: { value: TravelPace; label: string }[] = [
  { value: 'relaxed', label: '轻松' },
  { value: 'moderate', label: '适中' },
  { value: 'intense', label: '紧凑' }
];

const STYLE_OPTIONS: { value: TravelStyle; label: string }[] = [
  { value: 'self_drive', label: '自驾' },
  { value: 'car_free', label: '公共交通' }
];

const COMPANION_OPTIONS: { value: TravelCompanion; label: string }[] = [
  { value: 'solo', label: '独自' },
  { value: 'couple', label: '情侣' },
  { value: 'family_kids', label: '亲子' },
  { value: 'family_elder', label: '携长辈' },
  { value: 'friends', label: '朋友' },
  { value: 'roommates', label: '室友/宿舍' },
  { value: 'club', label: '社团/班级' }
];

const DORM_CURFEW_OPTIONS: { value: string; label: string }[] = [
  { value: 'none', label: '无门禁' },
  { value: '22:30', label: '22:30' },
  { value: '23:00', label: '23:00' },
  { value: '23:30', label: '23:30' }
];

/** 无已保存偏好时的表单默认值（与攻略生成 / 盲盒抽取页的默认档位一致） */
const DEFAULT_PACE: TravelPace = 'moderate';
const DEFAULT_BUDGET = BUDGET_LEVELS[1].label;
const DEFAULT_STYLE: TravelStyle = 'car_free';

const TravelProfilePage: React.FC = () => {
  const { user, ensureLogin, setTravelProfile } = useUserStore();
  const isPublic = user?.identity === 'public';
  const [pace, setPace] = useState<TravelPace>(DEFAULT_PACE);
  const [budgetLevel, setBudgetLevel] = useState(DEFAULT_BUDGET);
  const [travelStyle, setTravelStyle] = useState<TravelStyle>(DEFAULT_STYLE);
  const [companion, setCompanion] = useState<TravelCompanion | undefined>(undefined);
  const [campusCity, setCampusCity] = useState('');
  const [hasStudentId, setHasStudentId] = useState<boolean>(true);
  const [dormCurfew, setDormCurfew] = useState<string>(DEFAULT_DORM_CURFEW);
  const [dietary, setDietary] = useState<string[]>([]);
  const [avoid, setAvoid] = useState<string[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [saving, setSaving] = useState(false);

  useDidShow(() => {
    ensureLogin()
      .then((u) => {
        const defaultBudget =
          u.identity === 'public' ? BUDGET_LEVELS[2].label : BUDGET_LEVELS[1].label;
        const p = u.travelProfile;
        if (!p) {
          setPace(DEFAULT_PACE);
          setBudgetLevel(defaultBudget);
          setTravelStyle(DEFAULT_STYLE);
          setCompanion(undefined);
          setCampusCity(u.socialProfile?.homeCity || '');
          setHasStudentId(u.identity !== 'public');
          setDormCurfew(u.identity === 'public' ? 'none' : DEFAULT_DORM_CURFEW);
          setDietary([]);
          setAvoid([]);
          return;
        }
        setPace(p.pace);
        setBudgetLevel(normalizeBudgetLevel(p.budgetLevel, defaultBudget));
        setTravelStyle(p.travelStyle);
        setCompanion(p.companion);
        setCampusCity(p.campusCity || u.socialProfile?.homeCity || '');
        setHasStudentId(u.identity === 'public' ? false : p.hasStudentId !== false);
        setDormCurfew(p.dormCurfew || (u.identity === 'public' ? 'none' : DEFAULT_DORM_CURFEW));
        setDietary([...(p.dietary || [])]);
        setAvoid([...(p.avoid || [])]);
      })
      .catch((err) => {
        console.error('[travelProfile] ensureLogin 失败:', err);
      });
  });

  /** 新增饮食偏好：去重、限长、限量（与 interests 自定义标签同规则） */
  const onAddDietary = () => {
    const label = inputValue.trim();
    if (!label) return;
    if (label.length > DIETARY_MAX_LEN) {
      Taro.showToast({ title: `每项不超过 ${DIETARY_MAX_LEN} 个字`, icon: 'none' });
      return;
    }
    if (dietary.includes(label)) {
      Taro.showToast({ title: '已经有这一项啦', icon: 'none' });
      return;
    }
    if (dietary.length >= DIETARY_MAX_COUNT) {
      Taro.showToast({ title: `最多 ${DIETARY_MAX_COUNT} 项`, icon: 'none' });
      return;
    }
    setDietary((prev) => [...prev, label]);
    setInputValue('');
  };

  const onRemoveDietary = (label: string) => {
    setDietary((prev) => prev.filter((t) => t !== label));
  };

  const onSave = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const cleanCampusCity = campusCity.trim().slice(0, CAMPUS_CITY_MAX_LEN);
      const payload = {
        pace,
        budgetLevel,
        travelStyle,
        ...(companion ? { companion } : {}),
        ...(cleanCampusCity ? { campusCity: cleanCampusCity } : {}),
        hasStudentId: isPublic ? false : hasStudentId,
        dormCurfew: isPublic ? 'none' : dormCurfew,
        dietary,
        avoid
      };
      // api.ts 由并行任务占用，偏好保存直接走 callFunction（R5 T12 约定）
      await callFunction<User>('login', { action: 'updateTravelProfile', payload });
      setTravelProfile({ ...payload, updatedAt: new Date().toISOString() });
      Taro.showToast({ title: '已保存', icon: 'success' });
      // 页面栈只有 1 层时 navigateBack 会报错，改为 reLaunch（AGENTS 1.3）
      setTimeout(() => {
        if (Taro.getCurrentPages().length > 1) Taro.navigateBack();
        else Taro.reLaunch({ url: '/pages/profile/profile' });
      }, 600);
    } catch (e) {
      console.error('[travelProfile] 保存失败:', e);
      Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>旅行偏好</Text>
        <Text className={styles.sub}>保存后，攻略生成与盲盒抽取会默认带入</Text>
      </View>

      {/* 节奏 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>出行节奏</Text>
        </View>
        <View className={styles.chipGrid}>
          {PACE_OPTIONS.map((o) => (
            <View
              key={o.value}
              className={`${styles.chip} ${pace === o.value ? styles.chipActive : ''}`}
              onClick={() => setPace(o.value)}
            >
              <Text className={pace === o.value ? styles.chipTextActive : styles.chipText}>
                {o.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* 预算档位 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>预算档位</Text>
        </View>
        <View className={styles.chipGrid}>
          {BUDGET_LEVELS.map((b) => (
            <View
              key={b.label}
              className={`${styles.chip} ${budgetLevel === b.label ? styles.chipActive : ''}`}
              onClick={() => setBudgetLevel(b.label)}
            >
              <Text className={budgetLevel === b.label ? styles.chipTextActive : styles.chipText}>
                {b.label}
              </Text>
            </View>
          ))}
        </View>
        <Text className={styles.secNote}>
          {BUDGET_LEVELS.find((b) => b.label === budgetLevel)?.desc}
        </Text>
      </View>

      {/* 出行方式 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>出行方式</Text>
        </View>
        <View className={styles.chipGrid}>
          {STYLE_OPTIONS.map((o) => (
            <View
              key={o.value}
              className={`${styles.chip} ${travelStyle === o.value ? styles.chipActive : ''}`}
              onClick={() => setTravelStyle(o.value)}
            >
              <Text className={travelStyle === o.value ? styles.chipTextActive : styles.chipText}>
                {o.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* 同行构成：可不选（再点一次取消） */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>同行构成</Text>
          <Text className={styles.secSub}>可不选</Text>
        </View>
        <View className={styles.chipGrid}>
          {COMPANION_OPTIONS.filter((o) => {
            if (!isPublic) return true;
            if (o.value !== 'roommates' && o.value !== 'club') return true;
            return companion === o.value;
          }).map((o) => (
            <View
              key={o.value}
              className={`${styles.chip} ${companion === o.value ? styles.chipActive : ''}`}
              onClick={() => setCompanion(companion === o.value ? undefined : o.value)}
            >
              <Text className={companion === o.value ? styles.chipTextActive : styles.chipText}>
                {o.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* 出发城市 / 校园出行设置 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>
            {isPublic ? '常住出发城市' : '校园出行设置'}
          </Text>
          <Text className={styles.secSub}>
            {isPublic ? '默认带入盲盒与攻略' : '默认带入盲盒与体检'}
          </Text>
        </View>

        <View className={styles.subBlock}>
          <Text className={styles.subLabel}>
            {isPublic ? '常住城市' : '高校出发城市'}
          </Text>
          <Input
            className={styles.cityInput}
            value={campusCity}
            placeholder={isPublic ? '如：上海 / 成都' : '如：南京 / 成都'}
            placeholderClass={styles.addPlaceholder}
            maxlength={CAMPUS_CITY_MAX_LEN}
            confirmType='done'
            onInput={(e) => setCampusCity(e.detail.value)}
          />
          <View className={styles.chipWrap}>
            {CAMPUS_HOT_CITIES.map((city) => {
              const active = campusCity.trim() === city;
              return (
                <View
                  key={city}
                  className={`${styles.pillChip} ${active ? styles.chipActive : ''}`}
                  onClick={() => setCampusCity(city)}
                >
                  <Text className={active ? styles.chipTextActive : styles.chipText}>
                    {city}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>

        {!isPublic && (
          <>
            <View className={styles.subBlock}>
              <Text className={styles.subLabel}>持学生证优惠提醒</Text>
              <View className={styles.chipWrap}>
                <View
                  className={`${styles.pillChipWide} ${hasStudentId ? styles.chipActive : ''}`}
                  onClick={() => setHasStudentId(true)}
                >
                  <Text className={hasStudentId ? styles.chipTextActive : styles.chipText}>
                    已持学生证（默认享景区/高铁优惠）
                  </Text>
                </View>
                <View
                  className={`${styles.pillChipWide} ${!hasStudentId ? styles.chipActive : ''}`}
                  onClick={() => setHasStudentId(false)}
                >
                  <Text className={!hasStudentId ? styles.chipTextActive : styles.chipText}>
                    暂不使用
                  </Text>
                </View>
              </View>
            </View>

            <View className={styles.subBlock}>
              <Text className={styles.subLabel}>宿舍门禁提醒</Text>
              <View className={styles.curfewGrid}>
                {DORM_CURFEW_OPTIONS.map((o) => {
                  const active = dormCurfew === o.value;
                  return (
                    <View
                      key={o.value}
                      className={`${styles.chip} ${active ? styles.chipActive : ''}`}
                      onClick={() => setDormCurfew(o.value)}
                    >
                      <Text className={active ? styles.chipTextActive : styles.chipText}>
                        {o.label}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          </>
        )}
      </View>

      {/* 饮食偏好：短文本增删 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>饮食偏好</Text>
          <Text className={styles.secSub}>
            忌口与口味（{dietary.length}/{DIETARY_MAX_COUNT}）
          </Text>
        </View>

        {dietary.length > 0 && (
          <View className={styles.chipGrid}>
            {dietary.map((label) => (
              <View key={label} className={styles.chipRemovable}>
                <Text className={styles.chipText}>{label}</Text>
                <View className={styles.chipRemove} onClick={() => onRemoveDietary(label)}>
                  <Icon name='close' size={20} color='#8B857A' />
                </View>
              </View>
            ))}
          </View>
        )}

        <View className={styles.addRow}>
          <Input
            className={styles.addInput}
            value={inputValue}
            placeholder={`如：不吃辣、素食（≤${DIETARY_MAX_LEN} 字）`}
            placeholderClass={styles.addPlaceholder}
            maxlength={DIETARY_MAX_LEN}
            confirmType='done'
            onInput={(e) => setInputValue(e.detail.value)}
            onConfirm={onAddDietary}
          />
          <View
            className={`${styles.addBtn} ${inputValue.trim() ? '' : styles.addBtnDisabled}`}
            onClick={onAddDietary}
          >
            <Icon name='plus' size={24} color='#FFFFFF' />
            <Text className={styles.addBtnText}>添加</Text>
          </View>
        </View>
      </View>

      {/* 排除项：复用盲盒排除预设，多选 */}
      <View className={styles.card}>
        <View className={styles.secHead}>
          <Text className={styles.secTitle}>不想出现</Text>
          <Text className={styles.secSub}>与盲盒排除项共用</Text>
        </View>
        <View className={styles.chipGrid}>
          {BLINDBOX_EXCLUDES.map((x) => (
            <View
              key={x}
              className={`${styles.chip} ${avoid.includes(x) ? styles.chipActive : ''}`}
              onClick={() =>
                setAvoid((prev) =>
                  prev.includes(x) ? prev.filter((t) => t !== x) : [...prev, x]
                )
              }
            >
              <Text className={avoid.includes(x) ? styles.chipTextActive : styles.chipText}>
                {x}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className={styles.footer}>
        <Button type='primary' size='lg' block loading={saving} onClick={onSave}>
          保存偏好
        </Button>
      </View>
    </View>
  );
};

export default TravelProfilePage;
