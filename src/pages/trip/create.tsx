import React, { useMemo, useRef, useState } from 'react';
import { View, Text, Input, Picker } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import { tripApi } from '@/services/api';
import { requestSubscribes } from '@/utils/subscribe';
import {
  CAMPUS_TRIP_TEMPLATES,
  HOLIDAY_PRESETS,
  MAX_TRIP_DAYS,
  TRIP_TITLE_MAX,
  TRAVEL_STYLE_OPTIONS
} from '@/utils/constants';
import type { CampusTripTemplate, TemplateKey } from '@/utils/constants';
import type { TravelStyle } from '@/types';
import styles from './create.module.scss';

const SOURCE_LABEL: Record<string, string> = {
  manual: '自由创建',
  recommendation: '来自兴趣推荐',
  blindbox: '来自盲盒揭晓',
  template: '来自校园模板'
};

/** 模板 → 预填方案（纯本地计算，零请求；日期为建议值可自由调整） */
function resolveTemplatePlan(tpl: CampusTripTemplate) {
  let start = dayjs();
  let days = tpl.days;
  let holidayLabel = '';
  let fallback = false;
  if (tpl.holidayPreset) {
    const next = HOLIDAY_PRESETS.find(
      (p) => !dayjs(p.startDate).isBefore(dayjs(), 'day')
    );
    if (next) {
      start = dayjs(next.startDate);
      days = dayjs(next.endDate).diff(start, 'day') + 1;
      holidayLabel = next.label;
    } else {
      // 无未来假期档位：退化为今日 + 3 天，仍可自行调整
      fallback = true;
    }
  } else if (typeof tpl.startWeekday === 'number') {
    // 下个指定星期（今日即该星期时取 7 天后）
    const diff = ((tpl.startWeekday - dayjs().day() + 7) % 7) || 7;
    start = dayjs().add(diff, 'day');
  } else if (typeof tpl.startOffsetDays === 'number') {
    start = dayjs().add(tpl.startOffsetDays, 'day');
  }
  days = Math.min(days, MAX_TRIP_DAYS);
  return {
    startDate: start.format('YYYY-MM-DD'),
    endDate: start.add(days - 1, 'day').format('YYYY-MM-DD'),
    days,
    title: tpl.titleHint.replace('{days}', String(days)),
    holidayLabel,
    fallback
  };
}

const TripCreatePage: React.FC = () => {
  const router = useRouter();
  const cityParam = decodeURIComponent(router.params.city || '');
  const nameParam = decodeURIComponent(router.params.name || '');
  const source = router.params.source || 'manual';
  const refId = router.params.refId || '';
  const budgetParam = decodeURIComponent(router.params.budget || '');
  const daysParam = Number(router.params.days || 0);
  const titleParam = decodeURIComponent(router.params.title || '').trim();
  const templateParam = (router.params.template || '') as TemplateKey;

  /** 模板卡片数据（计算建议日期与默认标题） */
  const templatePlans = useMemo(
    () => CAMPUS_TRIP_TEMPLATES.map((tpl) => ({ tpl, plan: resolveTemplatePlan(tpl) })),
    []
  );

  const initialHit = templatePlans.find((v) => v.tpl.key === templateParam) || null;
  const today = dayjs().format('YYYY-MM-DD');
  const defaultStart = daysParam > 0 ? dayjs().add(7, 'day').format('YYYY-MM-DD') : today;
  const defaultEnd =
    daysParam > 0
      ? dayjs(defaultStart).add(daysParam - 1, 'day').format('YYYY-MM-DD')
      : defaultStart;
  const defaultTitle = titleParam
    ? titleParam.slice(0, TRIP_TITLE_MAX)
    : cityParam
      ? `${cityParam}${daysParam > 0 ? ` · ${daysParam}日行` : '出发计划'}`
      : '';

  let initTitle = defaultTitle;
  let initStart = defaultStart;
  let initEnd = defaultEnd;
  let initAutoTitle = '';
  let initPreSelect: { title: string; startDate: string; endDate: string } | null = null;
  if (initialHit) {
    initPreSelect = { title: defaultTitle, startDate: defaultStart, endDate: defaultEnd };
    initStart = initialHit.plan.startDate;
    initEnd = initialHit.plan.endDate;
    initAutoTitle = cityParam
      ? `${initialHit.tpl.label} · ${cityParam}${initialHit.plan.days}日`.slice(0, TRIP_TITLE_MAX)
      : initialHit.plan.title;
    initTitle = initAutoTitle;
  }

  const [title, setTitle] = useState(initTitle);
  const [city, setCity] = useState(cityParam);
  const [destName, setDestName] = useState(nameParam);
  const [startDate, setStartDate] = useState(initStart);
  const [endDate, setEndDate] = useState(initEnd);
  const [submitting, setSubmitting] = useState(false);
  /** 出行方式（S5：AI 分区约束与地图路段判定的输入；用户可随时切换筛选） */
  const [travelStyle, setTravelStyle] = useState<TravelStyle>('car_free');
  /** 校园模板选中项（直入与推荐/盲盒叠加均可用；再次点击取消） */
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateKey | null>(
    initialHit ? initialHit.tpl.key : null
  );
  /** 自动预填的标题（取消选中时只回滚未被用户改过的标题） */
  const autoTitleRef = useRef(initAutoTitle);
  /** 选中模板前的名称 / 日期快照（取消选中时恢复） */
  const preSelectRef = useRef<{ title: string; startDate: string; endDate: string } | null>(
    initPreSelect
  );

  const onPickTemplate = (tpl: CampusTripTemplate) => {
    if (selectedTemplate === tpl.key) {
      // 再次点击取消选中：恢复选中前的名称与日期
      if (autoTitleRef.current && title === autoTitleRef.current) {
        setTitle(preSelectRef.current?.title ?? '');
      }
      if (preSelectRef.current) {
        setStartDate(preSelectRef.current.startDate);
        setEndDate(preSelectRef.current.endDate);
      }
      autoTitleRef.current = '';
      preSelectRef.current = null;
      setSelectedTemplate(null);
      return;
    }
    const hit = templatePlans.find((v) => v.tpl.key === tpl.key);
    if (!hit) return;
    if (!selectedTemplate) {
      preSelectRef.current = { title, startDate, endDate };
    }
    // 名称在空着、或仍是自动预填值、或仍是推荐/盲盒默认标题时更新，保留用户手动输入
    if (!title.trim() || title === autoTitleRef.current || title === defaultTitle) {
      const nextAutoTitle = city.trim()
        ? `${tpl.label} · ${city.trim()}${hit.plan.days}日`.slice(0, TRIP_TITLE_MAX)
        : hit.plan.title;
      setTitle(nextAutoTitle);
      autoTitleRef.current = nextAutoTitle;
    }
    setStartDate(hit.plan.startDate);
    setEndDate(hit.plan.endDate);
    setSelectedTemplate(tpl.key);
    if (hit.plan.fallback) {
      Taro.showToast({
        title: '暂无未来假期建议，已按今日+3预填，可自行调整',
        icon: 'none'
      });
    }
  };

  const days = useMemo(() => {
    if (!startDate || !endDate) return 0;
    return dayjs(endDate).diff(dayjs(startDate), 'day') + 1;
  }, [startDate, endDate]);

  const tooLong = days > MAX_TRIP_DAYS;
  const invalidRange = days <= 0;

  const onPickStart = (e) => {
    const v = e.detail.value;
    setStartDate(v);
    if (dayjs(endDate).isBefore(dayjs(v))) setEndDate(v);
  };

  const onSubmit = async () => {
    // 订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过）
    await requestSubscribes(['tripRemind']);
    if (!title.trim()) {
      Taro.showToast({ title: '给出行起个名字', icon: 'none' });
      return;
    }
    if (!city.trim()) {
      Taro.showToast({ title: '填写目的地城市', icon: 'none' });
      return;
    }
    if (invalidRange) {
      Taro.showToast({ title: '结束日期不能早于开始', icon: 'none' });
      return;
    }
    if (tooLong) {
      Taro.showToast({ title: '太长啦，搭子会累', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      const trip = await tripApi.createTrip({
        title: title.trim().slice(0, TRIP_TITLE_MAX),
        startDate,
        endDate,
        destination: {
          city: city.trim(),
          name: destName.trim() || city.trim()
        },
        travelStyle,
        sourceType: (selectedTemplate ? 'template' : source) as
          | 'manual'
          | 'recommendation'
          | 'blindbox'
          | 'template',
        sourceRefId: selectedTemplate || refId || undefined
      });
      Taro.showToast({ title: '创建成功', icon: 'success' });
      setTimeout(() => {
        Taro.redirectTo({ url: `/pages/trip/detail?tripId=${trip._id}` });
      }, 500);
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '创建失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className={styles.page}>
      {source !== 'manual' && (
        <View className={styles.sourceTag}>
          <Text className={styles.sourceText}>{SOURCE_LABEL[source] || source}</Text>
          {budgetParam && <Text className={styles.sourceBudget}>预算 · {budgetParam}</Text>}
        </View>
      )}

      <View className={styles.section}>
        <Text className={styles.label}>
          {source === 'manual' ? '校园出行模板' : '叠加校园场景（选填）'}
        </Text>
        <View className={styles.templateGrid}>
          {templatePlans.map(({ tpl, plan }) => {
            const active = selectedTemplate === tpl.key;
            return (
              <View
                key={tpl.key}
                className={`${styles.templateCard} ${active ? styles.templateCardActive : ''}`}
                onClick={() => onPickTemplate(tpl)}
              >
                <View className={styles.templateHead}>
                  <View
                    className={`${styles.templateIcon} ${
                      active ? styles.templateIconActive : ''
                    }`}
                  >
                    <Icon name={tpl.icon} size={32} color={active ? '#2E4B3F' : '#B98E5F'} />
                  </View>
                  {active && <Icon name='check' size={26} color='#2E4B3F' />}
                </View>
                <Text className={styles.templateLabel}>{tpl.label}</Text>
                <Text className={styles.templateDesc}>{tpl.desc}</Text>
                <Text className={styles.templateMeta}>
                  {plan.holidayLabel
                    ? `${plan.holidayLabel} · ${plan.days} 天`
                    : `建议 ${plan.days} 天`}
                </Text>
              </View>
            );
          })}
        </View>
        <Text className={styles.templateHint}>
          选中即预填建议天数与场景主题（建议日期，可按校历自由调整）
        </Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>出行名称</Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder='如：洱海环线慢游记'
            placeholderClass={styles.placeholder}
            value={title}
            maxlength={TRIP_TITLE_MAX}
            onInput={(e) => setTitle(e.detail.value)}
          />
        </View>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>目的地</Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder='城市（如：大理）'
            placeholderClass={styles.placeholder}
            value={city}
            maxlength={12}
            onInput={(e) => setCity(e.detail.value)}
          />
        </View>
        <View className={styles.inputWrapGap}>
          <Input
            className={styles.input}
            placeholder='具体地点（选填，如：大理古城）'
            placeholderClass={styles.placeholder}
            value={destName}
            maxlength={20}
            onInput={(e) => setDestName(e.detail.value)}
          />
        </View>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>出行方式</Text>
        <View className={styles.dateRow}>
          {TRAVEL_STYLE_OPTIONS.map((o) => (
            <Tag
              key={o.value}
              label={o.label}
              selected={travelStyle === o.value}
              onClick={() => setTravelStyle(o.value)}
            />
          ))}
        </View>
        <Text className={styles.daysHint}>
          {TRAVEL_STYLE_OPTIONS.find((o) => o.value === travelStyle)?.desc}（生成攻略与地图路线都会按此调整，可随时切换）
        </Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>日期区间</Text>
        <View className={styles.dateRow}>
          <Picker mode='date' value={startDate} onChange={onPickStart}>
            <View className={styles.dateCell}>
              <Text className={styles.dateLabel}>开始</Text>
              <Text className={styles.dateValue}>{startDate || '选择日期'}</Text>
            </View>
          </Picker>
          <Icon name='arrow-right' size={28} color='#B0A89A' />
          <Picker mode='date' value={endDate} start={startDate} onChange={(e) => setEndDate(e.detail.value)}>
            <View className={styles.dateCell}>
              <Text className={styles.dateLabel}>结束</Text>
              <Text className={styles.dateValue}>{endDate || '选择日期'}</Text>
            </View>
          </Picker>
        </View>
        {days > 0 && (
          <Text className={`${styles.daysHint} ${tooLong ? styles.daysHintWarn : ''}`}>
            共 {days} 天{tooLong ? ` · 超过 ${MAX_TRIP_DAYS} 天，搭子会累` : ''}
          </Text>
        )}
      </View>

      <View className={styles.footer}>
        <Button type='primary' size='lg' block loading={submitting} onClick={onSubmit}>
          创建出行
        </Button>
      </View>
    </View>
  );
};

export default TripCreatePage;
