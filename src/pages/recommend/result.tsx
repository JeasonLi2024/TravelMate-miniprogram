import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import LoadingMask from '@/components/LoadingMask';
import Empty from '@/components/Empty';
import { aiApi, weatherApi } from '@/services/api';
import { useTripStore } from '@/stores/trip';
import type { City, DestinationCandidate } from '@/types';
import styles from './result.module.scss';

/** R5 §5.3：手动搜城市的空态引导（推荐列表为空 / 搜索无结果时都出现） */
const CITY_SEARCH_GUIDANCE = '没有心仪的？手动搜一个城市';

const RecommendResultPage: React.FC = () => {
  const router = useRouter();
  const { trips, fetchTrips } = useTripStore();
  const tagsParam = decodeURIComponent(router.params.tags || '');
  const tags = tagsParam ? tagsParam.split(',') : [];

  const [results, setResults] = useState<DestinationCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloading, setReloading] = useState(false);

  // ---- 手动搜城市（R5 §5.3 / G-12）----
  const [cityKeyword, setCityKeyword] = useState('');
  const [cityResults, setCityResults] = useState<City[]>([]);
  const [searchingCity, setSearchingCity] = useState(false);
  const [searchedKw, setSearchedKw] = useState('');
  const [selectedCity, setSelectedCity] = useState<City | null>(null);
  const citySearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** isRetry：换一批 / 失败重试 —— 都跳过缓存重新生成 */
  const load = (isRetry = false) => {
    if (isRetry) setReloading(true);
    else setLoading(true);
    setError('');
    aiApi
      .recommend(tags, undefined, isRetry)
      .then((rec) => setResults(rec.results || []))
      .catch((e) => setError(e?.message || '灵感走神了'))
      .finally(() => {
        setLoading(false);
        setReloading(false);
      });
  };

  useEffect(() => {
    load();
    fetchTrips().catch(() => undefined);
    return () => {
      if (citySearchTimer.current) clearTimeout(citySearchTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 加入投票：选择一次筹备中的出行 */
  const addToVote = (c: DestinationCandidate) => {
    const eligible = trips.filter(
      (t) => t.status === 'planning' || t.status === 'voting'
    );
    if (eligible.length === 0) {
      Taro.showModal({
        title: '先创建一次出行',
        content: '投票依附于出行，还没有可投票的出行。现在创建？',
        confirmText: '去创建',
        confirmColor: '#2E4B3F',
        success: (res) => {
          if (res.confirm) {
            Taro.navigateTo({
              url: `/pages/trip/create?city=${encodeURIComponent(c.city)}&name=${encodeURIComponent(c.name)}`
            });
          }
        }
      });
      return;
    }
    Taro.showActionSheet({
      itemList: eligible.slice(0, 6).map((t) => `${t.title}（${t.destination.city}）`),
      itemColor: '#2E4B3F',
      success: (res) => {
        const trip = eligible[res.tapIndex];
        const opt = {
          label: c.name,
          poiName: c.name,
          city: c.city
        };
        Taro.navigateTo({
          url: `/pages/vote/create?tripId=${trip._id}&prefill=${encodeURIComponent(JSON.stringify(opt))}`
        });
      }
    }).catch(() => undefined);
  };

  const createTrip = (c: DestinationCandidate) => {
    Taro.navigateTo({
      url: `/pages/trip/create?city=${encodeURIComponent(c.city)}&name=${encodeURIComponent(c.name)}&source=recommendation`
    });
  };

  /** 搜索城市：与 WeatherBar 同源（weatherApi.searchCity，GeoAPI ≤10 条），只取前 5 个候选 */
  const runCitySearch = (raw: string) => {
    const kw = raw.trim();
    if (!kw) return;
    setSearchingCity(true);
    weatherApi
      .searchCity(kw)
      .then((list) => {
        setCityResults(list.slice(0, 5));
        setSearchedKw(kw);
      })
      .catch((e) => {
        console.error('recommend searchCity failed:', e);
        // 静默降级：不打断推荐流，只提示换个名字
        Taro.showToast({ title: '没有找到该城市，换个名字试试', icon: 'none' });
      })
      .finally(() => setSearchingCity(false));
  };

  /** 输入防抖 400ms 自动搜索 */
  const handleCityInput = (value: string) => {
    setCityKeyword(value);
    if (citySearchTimer.current) clearTimeout(citySearchTimer.current);
    const kw = value.trim();
    if (!kw) {
      setCityResults([]);
      setSearchedKw('');
      return;
    }
    citySearchTimer.current = setTimeout(() => runCitySearch(kw), 400);
  };

  const pickCity = (c: City) => {
    if (citySearchTimer.current) clearTimeout(citySearchTimer.current);
    setSelectedCity(c);
    setCityKeyword('');
    setCityResults([]);
    setSearchedKw('');
  };

  /** 选中候选 → 城市卡直接创建出行：复用推荐卡同一跳转（trip/create 的 city/name 参数）。
   *  trip/create 只接收 city/name/source/refId/budget/days，不接受 lat/lng，故不传坐标。 */
  const createTripFromCity = (c: City) => {
    Taro.navigateTo({
      url: `/pages/trip/create?city=${encodeURIComponent(c.name)}&name=${encodeURIComponent(c.name)}`
    });
  };

  /** 城市卡的区划行：省份 +（境外时）国家 */
  const cityRegion = selectedCity
    ? [
        selectedCity.province || '',
        selectedCity.country && selectedCity.country !== '中国' ? selectedCity.country : ''
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  if (loading || reloading) {
    return (
      <LoadingMask
        visible
        title='灵感整理中'
        stages={[
          '正在阅读你的兴趣口味…',
          '正在翻遍真实目的地…',
          '正在计算匹配度…'
        ]}
      />
    );
  }

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>为你挑选的 {results.length} 个目的地</Text>
        <Text className={styles.sub}>基于标签：{tags.join(' / ')}</Text>
      </View>

      {/* 手动搜城市（R5 §5.3）：位于结果区顶部，候选下拉为普通文档流，不与卡片重叠 */}
      <View className={styles.searchSection}>
        <View className={styles.searchRow}>
          <Input
            className={styles.searchInput}
            value={cityKeyword}
            placeholder='输入城市名，如「泉州」'
            onInput={(e) => handleCityInput(e.detail.value)}
            confirmType='search'
            onConfirm={() => runCitySearch(cityKeyword)}
          />
          <Button
            type='primary'
            size='md'
            loading={searchingCity}
            onClick={() => runCitySearch(cityKeyword)}
          >
            搜索
          </Button>
        </View>

        {cityResults.length > 0 && (
          <View className={styles.cityDropdown}>
            {cityResults.map((c) => (
              <View key={c.id} className={styles.cityOption} onClick={() => pickCity(c)}>
                <Text className={styles.cityOptionName}>
                  {c.name}
                  {c.country && c.country !== '中国' ? ` · ${c.country}` : ''}
                </Text>
                {c.province && (
                  <Text className={styles.cityOptionProvince}>{c.province}</Text>
                )}
              </View>
            ))}
          </View>
        )}

        {searchedKw && cityResults.length === 0 && !searchingCity && (
          <Empty
            icon='search'
            title={CITY_SEARCH_GUIDANCE}
            desc={`没有找到「${searchedKw}」，换个名字再试一次`}
          />
        )}
      </View>

      {/* 搜索选中的城市卡：直接创建出行 */}
      {selectedCity && (
        <View className={styles.card}>
          <Text className={styles.name}>{selectedCity.name}</Text>
          {cityRegion && <Text className={styles.region}>{cityRegion}</Text>}
          <View className={styles.cityCardActions}>
            <Button
              type='primary'
              size='md'
              block
              icon='navigation'
              onClick={() => selectedCity && createTripFromCity(selectedCity)}
            >
              创建出行
            </Button>
          </View>
        </View>
      )}

      {error ? (
        <Empty
          icon='sparkles'
          title='灵感走神了'
          desc={error}
          actionText='点我重试'
          onAction={() => load(true)}
        />
      ) : results.length === 0 ? (
        <Empty
          icon='search'
          title={CITY_SEARCH_GUIDANCE}
          desc='在上方搜索框输入城市名，选中候选后可直接创建出行'
        />
      ) : (
        results.map((c, i) => (
          <View
            key={c.name}
            className={styles.card}
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <View className={styles.cardHead}>
              <View>
                <Text className={styles.name}>{c.name}</Text>
                <Text className={styles.region}>
                  {c.region} · {c.city}
                </Text>
              </View>
              <View className={styles.scoreWrap}>
                <View className={styles.scoreBar}>
                  <View
                    className={styles.scoreFill}
                    style={{ width: `${c.matchScore}%` }}
                  />
                </View>
                <Text className={styles.scoreText}>{c.matchScore} 匹配</Text>
              </View>
            </View>

            <Text className={styles.reason}>{c.reason}</Text>
            <Text className={styles.season}>最佳季节 · {c.bestSeason}</Text>

            <View className={styles.tagRow}>
              {c.tags.map((t) => (
                <Tag key={t} label={t} readonly size='sm' />
              ))}
            </View>

            <View className={styles.btnRow}>
              <View className={styles.voteBtn} onClick={() => addToVote(c)}>
                <Text className={styles.voteBtnText}>加入投票</Text>
              </View>
              <View className={styles.createBtn} onClick={() => createTrip(c)}>
                <Text className={styles.createBtnText}>创建出行</Text>
              </View>
            </View>
          </View>
        ))
      )}

      <View className={styles.retryWrap}>
        <Button type='secondary' size='md' onClick={() => load(true)}>
          换一批灵感
        </Button>
      </View>
    </View>
  );
};

export default RecommendResultPage;
