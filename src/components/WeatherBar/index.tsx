import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Input } from '@tarojs/components';
import { weatherApi } from '@/services/api';
import Icon, { type IconName } from '@/components/Icon';
import type { Forecast, City } from '@/types';
import styles from './index.module.scss';

interface Props {
  /** 目的地：城市名或坐标（GCJ-02） */
  city: { name?: string; lat?: number; lng?: number };
  /** 加载/失败都静默，组件自隐藏 */
}

/** 天气文案 → 品牌图标 */
const iconOf = (text: string): IconName => {
  if (/雷/.test(text)) return 'thunder';
  if (/雪|冰雹/.test(text)) return 'snow';
  if (/雨/.test(text)) return 'rain';
  if (/雾|霾|沙/.test(text)) return 'fog';
  if (/多云|阴/.test(text)) return 'cloud';
  return 'sun';
};

const dayLabelOf = (dateStr: string, index: number): string => {
  if (index === 0) return '今天';
  if (index === 1) return '明天';
  if (index === 2) return '后天';
  return dateStr.slice(5).replace('-', '/');
};

const WeatherBar: React.FC<Props> = ({ city }) => {
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<City[]>([]);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async (c: Props['city']) => {
    if (!c || (!c.name && typeof c.lat !== 'number')) return;
    try {
      const f = await weatherApi.getForecast(c);
      setForecast(f);
    } catch (e) {
      // 全部供应商失败：静默降级，隐藏天气条
      setForecast(null);
    }
  }, []);

  useEffect(() => {
    load(city);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city.name, city.lat, city.lng]);

  const doSearch = async () => {
    const kw = keyword.trim();
    if (!kw) return;
    setSearching(true);
    try {
      const list = await weatherApi.searchCity(kw);
      setResults(list);
    } catch (e) {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const pickCity = (c: City) => {
    setResults([]);
    setKeyword('');
    load({ name: c.name });
  };

  if (!forecast) return null;
  const [today, tomorrow] = forecast.days;

  return (
    <View className={styles.wrapper}>
      {/* 天气条（今/明两天） */}
      <View className={styles.bar} onClick={() => setDrawerOpen(true)}>
        <View className={styles.city}>
          <Icon name='pin' size={24} color='#B98E5F' />
          <Text className={styles.cityName}>{forecast.city.name}</Text>
        </View>
        <View className={styles.dayCell}>
          <Icon name={iconOf(today.text)} size={30} color='#B98E5F' />
          <Text className={styles.dayTag}>{dayLabelOf(today.date, 0)}</Text>
          <Text className={styles.dayText}>
            {today.tempMin}~{today.tempMax}° {today.text}
          </Text>
        </View>
        {tomorrow && (
          <View className={styles.dayCell}>
            <Icon name={iconOf(tomorrow.text)} size={30} color='#B98E5F' />
            <Text className={styles.dayTag}>{dayLabelOf(tomorrow.date, 1)}</Text>
            <Text className={styles.dayText}>
              {tomorrow.tempMin}~{tomorrow.tempMax}° {tomorrow.text}
            </Text>
          </View>
        )}
        <View className={styles.barArrow}>
          <Icon name='chevron-right' size={26} color='#B0A89A' />
        </View>
      </View>

      {/* 半屏抽屉：3 日预报 + 城市搜索 */}
      {drawerOpen && (
        <View className={styles.mask} onClick={() => setDrawerOpen(false)}>
          <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
            <View className={styles.drawerHead}>
              <Text className={styles.drawerTitle}>{forecast.city.name} · 未来 3 天</Text>
              <View className={styles.drawerClose} onClick={() => setDrawerOpen(false)}>
                <Icon name='close' size={28} color='#B0A89A' />
              </View>
            </View>

            <View className={styles.forecastList}>
              {forecast.days.map((d, i) => (
                <View key={d.date} className={styles.forecastRow}>
                  <Text className={styles.forecastDay}>{dayLabelOf(d.date, i)}</Text>
                  <View className={styles.forecastIcon}>
                    <Icon name={iconOf(d.text)} size={30} color='#B98E5F' />
                  </View>
                  <Text className={styles.forecastText}>{d.text}</Text>
                  <Text className={styles.forecastTemp}>
                    {d.tempMin}~{d.tempMax}°
                  </Text>
                  <Text className={styles.forecastMeta}>
                    {d.windDir} {d.windScale} 级
                  </Text>
                </View>
              ))}
            </View>

            <View className={styles.searchSection}>
              <View className={styles.searchLabel}>
                <Icon name='search' size={26} color='#2E4B3F' />
                <Text className={styles.searchLabelText}>查其他城市</Text>
              </View>
              <View className={styles.searchRow}>
                <Input
                  className={styles.searchInput}
                  value={keyword}
                  placeholder='输入城市名，如：大理'
                  onInput={(e) => setKeyword(e.detail.value)}
                  confirmType='search'
                  onConfirm={doSearch}
                />
                <View className={styles.searchBtn} onClick={doSearch}>
                  <Text className={styles.searchBtnText}>{searching ? '搜索中' : '查询'}</Text>
                </View>
              </View>
              {results.length > 0 && (
                <View className={styles.resultList}>
                  {results.map((c) => (
                    <View
                      key={c.id}
                      className={styles.resultRow}
                      onClick={() => pickCity(c)}
                    >
                      <Text className={styles.resultName}>
                        {c.name}
                        {c.country && c.country !== '中国' ? ` · ${c.country}` : ''}
                      </Text>
                      <Text className={styles.resultProvince}>{c.province}</Text>
                    </View>
                  ))}
                </View>
              )}
              {results.length === 0 && keyword.trim() !== '' && !searching && (
                <Text className={styles.resultEmpty}>没有找到「{keyword}」</Text>
              )}
            </View>

            <Text className={styles.drawerFoot}>
              {forecast.fromCache ? '数据来自缓存 · ' : ''}
              {forecast.provider === 'qweather' ? '和风天气' : forecast.provider}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default WeatherBar;
