import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Input, Textarea, Image } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import LoadingMask from '@/components/LoadingMask';
import { tripApi, weatherApi } from '@/services/api';
import { aiGuide, aiImportGuide, uploadImagesToUrls } from '@/services/cloudai';
import { saveGuideHistory } from '@/services/guideHistory';
import { verifyGuideCoords, fetchCityDistricts } from '@/utils/poisearch';
import { buildCandidatePool } from '@/utils/candidatePool';
import { runGeoCheck } from '@/utils/geoCheck';
import { useTripStore } from '@/stores/trip';
import { useUserStore } from '@/stores/user';
import {
  BUDGET_LEVELS,
  CAMPUS_TRIP_TEMPLATES,
  GUIDE_PREFERENCES,
  GUIDE_MAX_DAYS,
  TRAVEL_STYLE_OPTIONS
} from '@/utils/constants';
import type { CampusTripTemplate } from '@/utils/constants';
import type { TravelPace, TravelStyle } from '@/types';
import styles from './generate.module.scss';

/** 偏好档案节奏 → 攻略偏好文案（模块级常量，避免三元内对象字面量，AGENTS 1.9） */
const PACE_LABELS: Record<TravelPace, string> = {
  relaxed: '节奏轻松',
  moderate: '节奏适中',
  intense: '节奏紧凑'
};

/** R5 §6.1：导入原文上限（服务端同样截断兜底） */
const IMPORT_TEXT_MAX = 5000;

/** R5 §6.1：导入截图上限（与 cloudai.IMPORT_IMAGE_MAX 同口径） */
const MAX_IMPORT_IMAGES = 9;

const GuideGeneratePage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const destParam = decodeURIComponent(router.params.destination || '');
  const { setGuideDraft } = useTripStore();

  const [destination, setDestination] = useState(destParam);
  const [days, setDays] = useState(3);
  const [prefs, setPrefs] = useState<string[]>([]);
  // 预算默认带入偏好档案（挂载即预填，先于任何交互；无档案或档位不在预设内时用原默认）
  const [budget, setBudget] = useState(() => {
    const p = useUserStore.getState().user?.travelProfile;
    return p && BUDGET_LEVELS.some((b) => b.label === p.budgetLevel)
      ? p.budgetLevel
      : BUDGET_LEVELS[1].label;
  });
  const [generating, setGenerating] = useState(false);
  /** 真实生成阶段文案（S9：aiGuide onStage 回调；导入流程复用同一遮罩展示阶段） */
  const [stageText, setStageText] = useState('正在查询目的地天气…');
  /** R5 §6.1 攻略导入：面板显隐 + 原文 + 进行中标记（独立 handler，不干扰正常生成） */
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  /** R5 §6.1 截图导入：已选截图本地临时路径（≤9 张；与文本导入每次运行二选一/可并用，不做结果合并） */
  const [importImages, setImportImages] = useState<string[]>([]);
  /** 出行方式（S5：行程级两派；默认取行程设置，可在此调整） */
  const [travelStyle, setTravelStyle] = useState<TravelStyle>('car_free');
  /** 注入上下文：搭子兴趣标签 + 出发日天气 */
  const [memberTags, setMemberTags] = useState<string[]>([]);
  const [weatherBrief, setWeatherBrief] = useState('');
  /** 校园模板行程：场景模板（sceneHint 随 preferences 注入，失败不阻断生成） */
  const [sceneTemplate, setSceneTemplate] = useState<CampusTripTemplate | null>(null);
  /** B1-2：同一份 3 天天气简报透传给 aiGuide（省一次云函数往返；ref 免重渲染） */
  const weatherFullRef = useRef<string>('');
  /** B1-4：候选池预热防抖定时器 */
  const prewarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** T12 偏好档案：饮食/排除项注入攻略偏好（无表单字段可显式选择，挂载时取一次） */
  const userIdentity = useUserStore((s) => s.user?.identity);
  const isPublic = userIdentity === 'public';
  const profile = useUserStore((s) => s.user?.travelProfile);
  const profileDietary = profile ? Array.from(new Set(profile.dietary || [])) : [];
  const profileAvoid = profile ? Array.from(new Set(profile.avoid || [])) : [];
  const profilePrefs = Array.from(
    new Set([
      ...profileDietary,
      ...(profileAvoid.length > 0 ? [`避开：${profileAvoid.join('、')}`] : [])
    ])
  );
  const campusHintParts: string[] = [];
  if (!isPublic) {
    if (profile?.hasStudentId) campusHintParts.push('学生证半价');
    if (profile?.dormCurfew && profile.dormCurfew !== 'none') {
      campusHintParts.push(`门禁 ${profile.dormCurfew}`);
    }
  }
  const hasCampusHint = campusHintParts.length > 0;

  useEffect(() => {
    if (!tripId) return;
    tripApi
      .getTrip(tripId)
      .then(async (t) => {
        // 行程出行方式 → 生成默认值
        setTravelStyle(t.travelStyle === 'self_drive' ? 'self_drive' : 'car_free');
        // 搭子兴趣标签融合（去重）
        setMemberTags([
          ...new Set((t.members || []).flatMap((m) => m.interestTags || []))
        ]);
        // 校园模板行程：查表命中才注入场景（查不到静默跳过，不影响攻略生成）
        if (t.sourceType === 'template' && t.sourceRefId) {
          const tpl = CAMPUS_TRIP_TEMPLATES.find((x) => x.key === t.sourceRefId);
          if (tpl) setSceneTemplate(tpl);
        }
        // 出发日天气一句话
        try {
          const f = await weatherApi.getForecast({
            name: t.destination.city,
            lat: t.destination.lat,
            lng: t.destination.lng
          });
          const day =
            (f.days || []).find((x) => x.date === t.startDate) || f.days?.[0];
          if (day) setWeatherBrief(`${day.text} ${day.tempMin}~${day.tempMax}°`);
          // B1-2：与 cloudai.fetchWeatherBrief 同构的 3 天简报（「日期:天气 min~max°」拼接）
          const full = (f.days || [])
            .map((d) => `${d.date}:${d.text} ${d.tempMin}~${d.tempMax}°`)
            .join('；');
          if (full) weatherFullRef.current = full;
        } catch (e) {
          // 天气获取失败：不注入
        }
      })
      .catch(() => undefined);
  }, [tripId]);

  /** B1-4/W3：候选池预热——挂载/目的地变化 debounce 800ms 后台建池与区县表
   *  （缓存 key 与正式链路一致，点「生成」时直接命中）；静默失败不阻断生成；卸载清定时器 */
  useEffect(() => {
    if (process.env.TARO_ENV !== 'weapp') return;
    const city = destination.trim();
    if (!city) return;
    if (prewarmTimerRef.current) clearTimeout(prewarmTimerRef.current);
    prewarmTimerRef.current = setTimeout(() => {
      // fire-and-forget：预热只写缓存与 warn 日志，不影响表单交互
      (async () => {
        try {
          const geo = await fetchCityDistricts(city);
          if (!geo || geo.districts.length === 0) return;
          await buildCandidatePool(city, geo, []);
        } catch (e: any) {
          console.warn('[generate] 候选池预热(静默失败):', city, e?.message || String(e));
        }
      })();
    }, 800);
    return () => {
      if (prewarmTimerRef.current) clearTimeout(prewarmTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destination]);

  const togglePref = (p: string) => {
    setPrefs((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  };

  const onGenerate = async () => {
    if (!destination.trim()) {
      Taro.showToast({ title: '告诉 AI 目的地', icon: 'none' });
      return;
    }
    setGenerating(true);
    try {
      // T12 偏好档案带入：节奏注入为一条偏好（用户已选含「节奏」芯片时不重复注入，避免冲突）；
      // 饮食偏好与排除项分开处理，排除项单独标明「避开：...」，不与正向偏好混排
      // 校园模板：sceneHint 并成一条偏好（去重后随 preferences 传 aiGuide）
      const paceLabel = profile ? PACE_LABELS[profile.pace] : '节奏轻松';
      const hasPaceChip = prefs.some((p) => p.includes('节奏'));
      const avoidConstraint =
        profileAvoid.length > 0 ? `避开：${profileAvoid.join('、')}` : '';
      const mergedPrefs = Array.from(
        new Set([
          ...(profile && !hasPaceChip ? [paceLabel] : []),
          ...(sceneTemplate ? [sceneTemplate.sceneHint] : []),
          ...prefs,
          ...profileDietary,
          ...(avoidConstraint ? [avoidConstraint] : [])
        ])
      );
      console.warn('[generate] preferences:', mergedPrefs.join(' | '));
      // 端侧 AI：模型经工具调用自动查天气 + 搜真实 POI 坐标
      const guide = await aiGuide({
        destination: destination.trim(),
        days,
        preferences: mergedPrefs.length ? mergedPrefs : [paceLabel],
        budget,
        travelStyle,
        memberTags: memberTags.length ? memberTags : undefined,
        weatherBrief: weatherFullRef.current || undefined,
        campusProfile: profile
          ? {
              hasStudentId: isPublic ? false : profile.hasStudentId,
              dormCurfew: isPublic ? 'none' : profile.dormCurfew,
              companion:
                isPublic && (profile.companion === 'roommates' || profile.companion === 'club')
                  ? undefined
                  : profile.companion,
              campusCity: profile.campusCity
            }
          : undefined,
        onStage: (s: string) => setStageText(s)
      });
      // 兜底：个别点位缺坐标时补搜（端侧工具已覆盖大部分；H5 跳过）
      const flat = guide.days.flatMap((d) => d.slots.flatMap((s) => s.items));
      const needVerify = flat.some(
        (it) => !(typeof it.lat === 'number' && typeof it.lng === 'number')
      );
      if (needVerify) {
        // 消歧上下文：已带坐标的点位（同名不同区县时取离上下文最近的候选）
        const context = flat
          .filter((it) => typeof it.lat === 'number' && typeof it.lng === 'number')
          .map((it) => ({ lat: it.lat as number, lng: it.lng as number }));
        const verified = await verifyGuideCoords(
          flat,
          destination.trim(),
          context.length ? context : undefined
        ).catch(
          (e: any) => {
            console.error(
              '[generate] verifyGuideCoords failed:',
              e?.message || JSON.stringify(e)?.slice(0, 150) || String(e)
            );
            return flat;
          }
        );
        const withCoord = verified.filter(
          (it) => typeof it.lat === 'number' && typeof it.lng === 'number'
        ).length;
        console.warn('[generate] verify done:', withCoord, '/', verified.length);
        // verified 与 flat 顺序一致：原引用 → 校准后对象（替换项为新对象）
        const byRef = new Map(flat.map((it, i) => [it, verified[i]]));
        guide.days.forEach((d) =>
          d.slots.forEach((s) =>
            s.items.forEach((it, i) => {
              const v = byRef.get(it);
              if (v && v !== it) s.items[i] = v;
            })
          )
        );
        // 坐标补全后做可达性校验与 R5 重排（S5 近似版；失败不阻塞产出）
        try {
          const geo = await fetchCityDistricts(destination.trim()).catch(() => null);
          const geoRes = await runGeoCheck(
            guide.days,
            travelStyle,
            geo && geo.districts.length ? geo : null
          );
          guide.days = geoRes.days;
          guide.quality = {
            violationsBefore: geoRes.violationsBefore,
            violationsAfter: geoRes.violationsAfter,
            notes: geoRes.notes
          };
          console.warn(
            `[generate] geoCheck: ${geoRes.violationsBefore} → ${geoRes.violationsAfter}`,
            geoRes.notes.join('；') || '无违规'
          );
        } catch (e: any) {
          console.error(
            '[generate] geoCheck failed:',
            e?.message || JSON.stringify(e)?.slice(0, 150) || String(e)
          );
        }
      }
      setGuideDraft(guide);
      // 历史版本落库（fire-and-forget，静默失败）
      saveGuideHistory(tripId, guide, 'ai');
      Taro.redirectTo({
        url: `/pages/guide/view?tripId=${tripId}&mode=draft&destination=${encodeURIComponent(destination.trim())}`
      });
    } catch (e: any) {
      console.error(
        '[aiGuide] failed:',
        e?.message || JSON.stringify(e)?.slice(0, 200) || String(e)
      );
      Taro.showToast({ title: e?.message || '生成失败，请重试', icon: 'none' });
    } finally {
      setGenerating(false);
    }
  };

  /** R5 §6.1 截图导入：chooseMedia 追加选择（累计 ≤9 张，超出提示） */
  const onPickImportImages = () => {
    const remain = MAX_IMPORT_IMAGES - importImages.length;
    if (remain <= 0) {
      Taro.showToast({ title: `最多添加 ${MAX_IMPORT_IMAGES} 张截图`, icon: 'none' });
      return;
    }
    try {
      Taro.chooseMedia({
        count: remain,
        mediaType: ['image'],
        sizeType: ['compressed'],
        success: (res) => {
          const paths = (res.tempFiles || [])
            .map((f) => f.tempFilePath)
            .filter((p) => typeof p === 'string' && !!p);
          if (paths.length === 0) return;
          setImportImages((prev) => [...prev, ...paths].slice(0, MAX_IMPORT_IMAGES));
        },
        fail: () => {
          // 用户取消选择：静默（AGENTS 1.8）
        }
      });
    } catch (e: any) {
      // 无 chooseMedia 的端（如部分 H5 环境）：降级为文字导入
      console.warn('[import] chooseMedia unavailable:', e?.message || String(e));
      Taro.showToast({ title: '截图导入仅支持小程序端', icon: 'none' });
    }
  };

  const onRemoveImportImage = (idx: number) => {
    setImportImages((prev) => prev.filter((_, i) => i !== idx));
  };

  /** R5 §6.1 导入提交：与正常生成共用下游链路（verifyGuideCoords → runGeoCheck → 存草稿/历史 → 进草稿编辑页） */
  const onImportSubmit = async () => {
    const text = importText.trim();
    const hasImages = importImages.length > 0;
    if (!text && !hasImages) {
      Taro.showToast({ title: '先粘贴攻略文字或添加截图', icon: 'none' });
      return;
    }
    const dest = destination.trim();
    if (!dest) {
      Taro.showToast({ title: '先填写目的地，便于校准地点坐标', icon: 'none' });
      return;
    }
    setImporting(true);
    setStageText(hasImages ? '正在上传截图…' : '正在解析攻略原文…');
    try {
      // 截图通道（R5 §6.1 spike）：先上传云存储换 https 链（模型只收 https）；与文本通道同一次运行二选一
      let imageUrls: string[] | undefined;
      if (hasImages) {
        imageUrls = await uploadImagesToUrls(importImages);
        if (imageUrls.length === 0) {
          throw new Error('截图上传不可用（当前端请粘贴文字导入）');
        }
        setStageText('正在识别攻略截图…');
      }
      // 超限抛场景文案、0 地点抛固定文案，均由本 catch toast（服务端 aiImportGuide）
      const guide = await aiImportGuide({ text, destination: dest, days, imageUrls });
      const poiCount = guide.days.reduce(
        (n, d) => n + d.slots.reduce((m, s) => m + s.items.length, 0),
        0
      );
      // 坐标校准：导入点位无预置坐标，无消歧上下文，整体走双源校准（失败保留原名，不阻塞）
      setStageText('正在校准地点坐标…');
      const flat = guide.days.flatMap((d) => d.slots.flatMap((s) => s.items));
      const verified = await verifyGuideCoords(flat, dest).catch((e: any) => {
        console.error(
          '[import] verifyGuideCoords failed:',
          e?.message || JSON.stringify(e)?.slice(0, 150) || String(e)
        );
        return flat;
      });
      // verified 与 flat 顺序一致：原引用 → 校准后对象（替换项为新对象）
      const byRef = new Map(flat.map((it, i) => [it, verified[i]]));
      guide.days.forEach((d) =>
        d.slots.forEach((s) =>
          s.items.forEach((it, i) => {
            const v = byRef.get(it);
            if (v && v !== it) s.items[i] = v;
          })
        )
      );
      // 可达性校验（与正常生成一致；失败不阻塞进入编辑），识别数量写入 quality.notes 在草稿页标注
      const importNote = `共识别 ${poiCount} 个地点（导入自攻略）`;
      try {
        const geo = await fetchCityDistricts(dest).catch(() => null);
        const geoRes = await runGeoCheck(
          guide.days,
          travelStyle,
          geo && geo.districts.length ? geo : null
        );
        guide.days = geoRes.days;
        guide.quality = {
          violationsBefore: geoRes.violationsBefore,
          violationsAfter: geoRes.violationsAfter,
          notes: [...geoRes.notes, importNote]
        };
        console.warn(
          `[import] geoCheck: ${geoRes.violationsBefore} → ${geoRes.violationsAfter}`,
          geoRes.notes.join('；') || '无违规'
        );
      } catch (e: any) {
        console.error(
          '[import] geoCheck failed:',
          e?.message || JSON.stringify(e)?.slice(0, 150) || String(e)
        );
        guide.quality = { violationsBefore: 0, violationsAfter: 0, notes: [importNote] };
      }
      setGuideDraft(guide);
      // 历史版本记为导入来源（fire-and-forget，静默失败）
      saveGuideHistory(tripId, guide, 'import');
      setImportOpen(false);
      Taro.redirectTo({
        url: `/pages/guide/view?tripId=${tripId}&mode=draft&destination=${encodeURIComponent(dest)}`
      });
    } catch (e: any) {
      console.error(
        '[import] failed:',
        e?.message || JSON.stringify(e)?.slice(0, 200) || String(e)
      );
      Taro.showToast({ title: e?.message || '导入失败，请重试', icon: 'none' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>AI 行程攻略</Text>
        <Text className={styles.sub}>按天 · 时段输出结构化建议，可编辑后写入行程</Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>目的地</Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder='如：大理'
            placeholderClass={styles.placeholder}
            value={destination}
            maxlength={12}
            onInput={(e) => setDestination(e.detail.value)}
          />
        </View>
      </View>

      <View className={styles.section}>
        <View className={styles.labelRow}>
          <Text className={styles.label}>天数</Text>
          <Text className={styles.daysNum}>{days} 天</Text>
        </View>
        <View className={styles.dayChips}>
          {[1, 2, 3, 4, 5, 7, GUIDE_MAX_DAYS].map((n) => (
            <View
              key={n}
              className={`${styles.dayChip} ${days === n ? styles.dayChipActive : ''}`}
              onClick={() => setDays(n)}
            >
              <Text className={days === n ? styles.dayChipTextActive : styles.dayChipText}>
                {n}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>出行方式</Text>
        <View className={styles.chipRow}>
          {TRAVEL_STYLE_OPTIONS.map((o) => (
            <Tag
              key={o.value}
              label={o.label}
              selected={travelStyle === o.value}
              onClick={() => setTravelStyle(o.value)}
            />
          ))}
        </View>
        <Text className={styles.sub}>
          {TRAVEL_STYLE_OPTIONS.find((o) => o.value === travelStyle)?.desc}
        </Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>偏好</Text>
        <View className={styles.chipRow}>
          {GUIDE_PREFERENCES.map((p) => (
            <Tag
              key={p}
              label={p}
              selected={prefs.includes(p)}
              onClick={() => togglePref(p)}
            />
          ))}
        </View>
        {(sceneTemplate || memberTags.length > 0 || weatherBrief || profilePrefs.length > 0 || hasCampusHint) && (
          <View className={styles.injectCard}>
            {sceneTemplate && (
              <View className={styles.injectText}>
                <Icon name={sceneTemplate.icon} size={28} color='#8A6B3F' />
                <Text>场景模板 · {sceneTemplate.label}</Text>
              </View>
            )}
            {profilePrefs.length > 0 && (
              <View className={styles.injectText}>
                <Icon name='target' size={28} color='#8A6B3F' />
                <Text>已带入偏好档案：{profilePrefs.join(' · ')}</Text>
              </View>
            )}
            {memberTags.length > 0 && (
              <View className={styles.injectText}>
                <Icon name='users' size={28} color='#8A6B3F' />
                <Text>已融合 {memberTags.length} 位搭子的兴趣标签</Text>
              </View>
            )}
            {weatherBrief && (
              <View className={styles.injectText}>
                <Icon name='cloud-sun' size={28} color='#8A6B3F' />
                <Text>出发天气：{weatherBrief}（AI 将自动安排雨天备选）</Text>
              </View>
            )}
            {hasCampusHint && (
              <View className={styles.campusInjectRow}>
                <Icon name='sparkles' size={28} color='#2E4B3F' />
                <Text className={styles.campusInjectText}>
                  已带入校园偏好：{campusHintParts.join(' · ')}
                </Text>
              </View>
            )}
          </View>
        )}
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>预算档位</Text>
        <View className={styles.budgetRow}>
          {BUDGET_LEVELS.map((b) => (
            <View
              key={b.label}
              className={`${styles.budgetChip} ${budget === b.label ? styles.budgetChipActive : ''}`}
              onClick={() => setBudget(b.label)}
            >
              <Text className={budget === b.label ? styles.budgetTextActive : styles.budgetText}>
                {b.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className={styles.footer}>
        <View className={styles.importEntry} onClick={() => setImportOpen(true)}>
          <Icon name='clipboard' size={28} color='#8A6B3F' />
          <Text className={styles.importEntryText}>导入已有攻略（抄作业）</Text>
        </View>
        <View className={styles.footerBtn} onClick={onGenerate}>
          <View className={styles.footerBtnText}>
            <Icon name='sparkles' size={30} color='#FFFFFF' />
            <Text>生成攻略</Text>
          </View>
        </View>
      </View>

      <LoadingMask
        visible={generating || importing}
        title={importing ? '攻略解析中' : '行程规划中'}
        stages={[stageText]}
      />

      {importOpen && (
        <View className={styles.importMask} onClick={() => setImportOpen(false)}>
          <View className={styles.importPanel} onClick={(e) => e.stopPropagation()}>
            <View className={styles.importHead}>
              <View className={styles.importTitleRow}>
                <Icon name='clipboard' size={32} color='#2E4B3F' />
                <Text className={styles.importTitle}>导入已有攻略</Text>
              </View>
              <View className={styles.importClose} onClick={() => setImportOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            <Text className={styles.importHint}>
              粘贴攻略文字或添加截图（最多 9 张），AI 提取真实地点并按就近原则分天；将按目的地「
              {destination.trim() || '未填写'}」· {days} 天校准坐标
            </Text>
            <View className={styles.importBox}>
              <Textarea
                className={styles.importArea}
                value={importText}
                maxlength={IMPORT_TEXT_MAX}
                placeholder='粘贴小红书 / 公众号攻略的文字内容（≤5000 字）'
                placeholderClass={styles.importPlaceholder}
                onInput={(e) => setImportText(e.detail.value.slice(0, IMPORT_TEXT_MAX))}
              />
              <Text className={styles.importCount}>
                {importText.length}/{IMPORT_TEXT_MAX}
              </Text>
            </View>
            <View className={styles.importImgRow} onClick={onPickImportImages}>
              <Icon name='image' size={28} color='#2E4B3F' />
              <Text className={styles.importImgRowText}>添加截图（最多 9 张）</Text>
            </View>
            {importImages.length > 0 && (
              <View className={styles.importGrid}>
                {importImages.map((p, i) => (
                  <View key={p} className={styles.importThumb}>
                    <Image className={styles.importThumbImg} src={p} mode='aspectFill' />
                    <View
                      className={styles.importThumbRemove}
                      onClick={() => onRemoveImportImage(i)}
                    >
                      <Icon name='close' size={20} color='#FFFFFF' />
                    </View>
                  </View>
                ))}
              </View>
            )}
            <View className={styles.importActions}>
              <Button type='primary' size='md' block loading={importing} onClick={onImportSubmit}>
                开始导入
              </Button>
            </View>
            <Text className={styles.importFoot}>导入结果与 AI 生成一样可编辑，识别数量会在草稿页标注</Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default GuideGeneratePage;
