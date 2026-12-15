import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import dayjs from 'dayjs';
import Empty from '@/components/Empty';
import Icon from '@/components/Icon';
import { tripApi, checklistApi, weatherApi } from '@/services/api';
import { useUserStore } from '@/stores/user';
import {
  SCENE_OPTIONS,
  CATEGORY_META,
  CATEGORY_ORDER,
  guessScene,
  tripDays,
  generateChecklistItems,
  weatherAdjust
} from '@/utils/checklistTemplates';
import type {
  Trip,
  Checklist,
  ChecklistItem,
  ChecklistScene,
  ChecklistCategory
} from '@/types';
import styles from './index.module.scss';

const ChecklistPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [loading, setLoading] = useState(true);
  const [scenePicker, setScenePicker] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<ChecklistCategory>('其他');

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checklistRef = useRef<Checklist | null>(null);
  checklistRef.current = checklist;

  const persist = useCallback(
    (next: Checklist) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        checklistApi
          .save({
            tripId: next.tripId,
            scene: next.scene,
            items: next.items,
            generatedBy: next.generatedBy
          })
          .catch(() => {
            Taro.showToast({ title: '同步失败，稍后重试', icon: 'none' });
          });
      }, 600);
    },
    []
  );

  /** 模板生成 + 天气加项（距出发 ≤3 天时按目的地天气补项，失败静默） */
  const buildFromTemplate = useCallback(
    async (t: Trip, sceneOverride?: ChecklistScene): Promise<Checklist> => {
      const scene =
        sceneOverride ||
        guessScene(
          user?.interestTags || [],
          t.sourceType === 'template' ? t.sourceRefId : undefined
        );
      const days = tripDays(t.startDate, t.endDate);
      let items = generateChecklistItems(scene, days, user?.interestTags || []);
      const dToStart = dayjs(t.startDate)
        .startOf('day')
        .diff(dayjs().startOf('day'), 'day');
      if (dToStart <= 3) {
        try {
          const forecast = await weatherApi.getForecast({
            name: t.destination.city,
            lat: t.destination.lat,
            lng: t.destination.lng
          });
          const res = weatherAdjust(items, forecast);
          if (res.adjusted > 0) {
            items = res.items;
            Taro.showToast({ title: `已按天气调整 ${res.adjusted} 项`, icon: 'none' });
          }
        } catch (e) {
          // 天气源不可用：不调整
        }
      }
      return {
        _id: '',
        tripId: t._id,
        ownerOpenid: '',
        scene,
        items,
        generatedBy: 'template',
        updatedAt: dayjs().toISOString()
      };
    },
    [user]
  );

  const load = async () => {
    try {
      const t = await tripApi.getTrip(tripId);
      setTrip(t);
      let cl = await checklistApi.getMy(tripId);
      if (!cl) {
        cl = await buildFromTemplate(t);
        const saved = await checklistApi.save({
          tripId: cl.tripId,
          scene: cl.scene,
          items: cl.items,
          generatedBy: cl.generatedBy
        });
        cl = saved;
      }
      setChecklist(cl);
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

  const total = checklist?.items.length || 0;
  const doneCount = checklist?.items.filter((i) => i.checked).length || 0;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  const toggleItem = (id: string) => {
    if (!checklistRef.current) return;
    const items = checklistRef.current.items.map((it) =>
      it.id === id ? { ...it, checked: !it.checked } : it
    );
    const next = { ...checklistRef.current, items };
    setChecklist(next);
    persist(next);
  };

  const addCustomItem = () => {
    const name = customName.trim();
    if (!name) {
      Taro.showToast({ title: '请输入物品名称', icon: 'none' });
      return;
    }
    if (!checklistRef.current) return;
    if (checklistRef.current.items.some((it) => it.name === name)) {
      Taro.showToast({ title: '清单里已有该物品', icon: 'none' });
      return;
    }
    const newItem: ChecklistItem = {
      id: `it_custom_${Date.now()}`,
      name,
      category: customCategory,
      checked: false
    };
    const next = {
      ...checklistRef.current,
      items: [...checklistRef.current.items, newItem]
    };
    setChecklist(next);
    setCustomName('');
    persist(next);
  };

  const removeCustomItem = (id: string) => {
    if (!checklistRef.current) return;
    const items = checklistRef.current.items.filter((it) => it.id !== id);
    const next = { ...checklistRef.current, items };
    setChecklist(next);
    persist(next);
  };

  const grouped = (items: ChecklistItem[]) => {
    const map = new Map<ChecklistCategory, ChecklistItem[]>();
    CATEGORY_ORDER.forEach((c) => map.set(c, []));
    items.forEach((it) => map.get(it.category)?.push(it));
    return CATEGORY_ORDER.map((c) => ({
      category: c,
      items: map.get(c) || []
    })).filter((g) => g.items.length > 0);
  };

  const applyScene = (scene: ChecklistScene) => {
    setScenePicker(false);
    if (!trip) return;
    const regenerate = async () => {
      const base = await buildFromTemplate(trip, scene);
      const next: Checklist = {
        ...(checklistRef.current || base),
        scene: base.scene,
        items: base.items,
        generatedBy: 'template',
        updatedAt: dayjs().toISOString()
      };
      setChecklist(next);
      persist(next);
    };
    const progress = doneCount > 0;
    if (progress) {
      Taro.showModal({
        title: '换个模板',
        content: '将按新场景重新生成清单，当前勾选进度会被覆盖',
        confirmColor: '#2E4B3F',
        success: (res) => {
          if (res.confirm) regenerate();
        }
      });
    } else {
      regenerate();
    }
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在打开行李箱…</Text>
        </View>
      </View>
    );
  }

  if (!trip) {
    return (
      <View className={styles.page}>
        <Empty icon='suitcase' title='出行不存在' desc='请从行程详情进入打包清单' />
      </View>
    );
  }

  const sceneMeta =
    SCENE_OPTIONS.find((s) => s.value === checklist?.scene) ||
    SCENE_OPTIONS[0];
  const isFinished = trip.status === 'finished';

  return (
    <View className={styles.page}>
      {/* 顶部：进度环 + 场景 */}
      <View className={styles.hero}>
        <View className={styles.heroTop}>
          <View className={styles.heroInfo}>
            <Text className={styles.heroTitle}>{trip.title}</Text>
            <Text className={styles.heroDate}>
              {trip.startDate} 至 {trip.endDate} · {trip.destination.city}
            </Text>
          </View>
          <View
            className={styles.sceneChip}
            onClick={() => setScenePicker(true)}
          >
            <Icon
              name={sceneMeta.icon}
              size={40}
              color='#B98E5F'
              className={styles.sceneIcon}
            />
            <Text className={styles.sceneName}>{checklist?.scene}模板</Text>
          </View>
        </View>
        <View className={styles.progressRow}>
          <View
            className={styles.ring}
            style={{ background: `conic-gradient(#2E4B3F ${pct}%, #EBE3D5 0%)` }}
          >
            <View className={styles.ringInner}>
              <Text className={styles.ringPct}>{pct}%</Text>
            </View>
          </View>
          <View className={styles.progressInfo}>
            <View className={styles.progressTitle}>
              <Icon name='suitcase' size={28} color='#B98E5F' />
              <Text>
                {isFinished
                  ? '返程检查 · 别把证件和物品落在青旅/民宿'
                  : doneCount === total && total > 0
                    ? '行李已备齐，出发！'
                    : '行李箱准备中'}
              </Text>
            </View>
            <Text className={styles.progressSub}>
              已备好 {doneCount} / {total} 件，勾选自动保存
            </Text>
          </View>
        </View>
      </View>

      {/* 添加自定义物品 */}
      {checklist && (
        <View className={styles.customCard}>
          <View className={styles.customHead}>
            <Icon name='plus' size={24} color='#2E4B3F' />
            <Text className={styles.customTitle}>添加自定义物品</Text>
          </View>
          <View className={styles.customInputRow}>
            <Input
              className={styles.customInput}
              value={customName}
              maxlength={16}
              placeholder='例如：学位服披肩、宿舍备用钥匙（≤16字）'
              placeholderClass={styles.customPlaceholder}
              onInput={(e) => setCustomName(e.detail.value)}
              onConfirm={addCustomItem}
            />
            <View className={styles.customAddBtn} onClick={addCustomItem}>
              <Text className={styles.customAddText}>添加</Text>
            </View>
          </View>
          <View className={styles.catChips}>
            {CATEGORY_ORDER.map((cat) => {
              const active = customCategory === cat;
              return (
                <View
                  key={cat}
                  className={`${styles.catChip} ${active ? styles.catChipOn : ''}`}
                  onClick={() => setCustomCategory(cat)}
                >
                  <Text
                    className={`${styles.catChipText} ${active ? styles.catChipTextOn : ''}`}
                  >
                    {cat}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {/* 分类分组清单 */}
      {checklist &&
        grouped(checklist.items).map((g) => {
          const gDone = g.items.filter((i) => i.checked).length;
          return (
            <View key={g.category} className={styles.group}>
              <View className={styles.groupHead}>
                <View className={styles.groupTitle}>
                  <Icon
                    name={CATEGORY_META[g.category].icon}
                    size={22}
                    color='#8A6B3F'
                  />
                  <Text>{g.category}</Text>
                </View>
                <Text className={styles.groupCount}>
                  {gDone}/{g.items.length}
                </Text>
              </View>
              {g.items.map((it) => (
                <View
                  key={it.id}
                  className={styles.item}
                  onClick={() => toggleItem(it.id)}
                >
                  <View
                    className={`${styles.checkbox} ${it.checked ? styles.checkboxOn : ''}`}
                  >
                    <Icon
                      name='check'
                      size={22}
                      color='#FFFFFF'
                      className={it.checked ? styles.checkMark : styles.checkMarkOff}
                    />
                  </View>
                  <Text
                    className={`${styles.itemName} ${it.checked ? styles.itemNameOn : ''}`}
                  >
                    {it.name}
                  </Text>
                  {it.id.startsWith('it_custom_') && (
                    <View
                      className={styles.deleteBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeCustomItem(it.id);
                      }}
                    >
                      <Icon name='trash' size={26} color='#B0A89A' />
                    </View>
                  )}
                </View>
              ))}
            </View>
          );
        })}

      <View className={styles.footer}>
        <Text className={styles.footerText}>
          清单按「{checklist?.scene}」模板 × 行程天数 × 兴趣标签生成，可换模板
        </Text>
      </View>

      {/* 场景选择抽屉 */}
      {scenePicker && (
        <View
          className={styles.mask}
          onClick={() => setScenePicker(false)}
        >
          <View className={styles.sheet} onClick={(e) => e.stopPropagation()}>
            <Text className={styles.sheetTitle}>选择打包模板</Text>
            {SCENE_OPTIONS.map((s) => (
              <View
                key={s.value}
                className={`${styles.sheetItem} ${
                  checklist?.scene === s.value ? styles.sheetItemOn : ''
                }`}
                onClick={() => applyScene(s.value)}
              >
                <Icon
                  name={s.icon}
                  size={44}
                  color='#B98E5F'
                  className={styles.sheetIcon}
                />
                <View className={styles.sheetInfo}>
                  <Text className={styles.sheetName}>{s.value}</Text>
                  <Text className={styles.sheetDesc}>{s.desc}</Text>
                </View>
                {checklist?.scene === s.value && (
                  <Text className={styles.sheetCurrent}>当前</Text>
                )}
              </View>
            ))}
            <View
              className={styles.sheetCancel}
              onClick={() => setScenePicker(false)}
            >
              <Text className={styles.sheetCancelText}>取消</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default ChecklistPage;
