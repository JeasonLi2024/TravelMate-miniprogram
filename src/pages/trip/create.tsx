import React, { useMemo, useState } from 'react';
import { View, Text, Input, Picker } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import { tripApi } from '@/services/api';
import { requestSubscribes } from '@/utils/subscribe';
import { MAX_TRIP_DAYS, TRIP_TITLE_MAX, TRAVEL_STYLE_OPTIONS } from '@/utils/constants';
import type { TravelStyle } from '@/types';
import styles from './create.module.scss';

const SOURCE_LABEL: Record<string, string> = {
  manual: '自由创建',
  recommendation: '来自兴趣推荐',
  blindbox: '来自盲盒揭晓'
};

const TripCreatePage: React.FC = () => {
  const router = useRouter();
  const cityParam = decodeURIComponent(router.params.city || '');
  const nameParam = decodeURIComponent(router.params.name || '');
  const source = router.params.source || 'manual';
  const refId = router.params.refId || '';
  const budgetParam = decodeURIComponent(router.params.budget || '');
  const daysParam = Number(router.params.days || 0);

  const today = dayjs().format('YYYY-MM-DD');
  const defaultStart = daysParam > 0 ? dayjs().add(7, 'day').format('YYYY-MM-DD') : today;

  const [title, setTitle] = useState(
    cityParam ? `${cityParam}${daysParam > 0 ? ` · ${daysParam}日行` : '出发计划'}` : ''
  );
  const [city, setCity] = useState(cityParam);
  const [destName, setDestName] = useState(nameParam);
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(
    daysParam > 0 ? dayjs(defaultStart).add(daysParam - 1, 'day').format('YYYY-MM-DD') : defaultStart
  );
  const [submitting, setSubmitting] = useState(false);
  /** 出行方式（S5：AI 分区约束与地图路段判定的输入；用户可随时切换筛选） */
  const [travelStyle, setTravelStyle] = useState<TravelStyle>('car_free');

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
        sourceType: source as 'manual' | 'recommendation' | 'blindbox',
        sourceRefId: refId || undefined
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
