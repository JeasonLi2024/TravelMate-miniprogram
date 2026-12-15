import React from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Tag from '@/components/Tag';
import Icon, { type IconName } from '@/components/Icon';
import { INTEREST_TAGS, MIN_INTEREST_TAGS, CAMPUS_TRIP_TEMPLATES, type TemplateKey } from '@/utils/constants';
import { useUserStore } from '@/stores/user';
import styles from './discover.module.scss';

const DiscoverPage: React.FC = () => {
  const { interestTags, ensureLogin } = useUserStore();

  useDidShow(() => {
    ensureLogin().catch(() => undefined);
  });

  const goInterests = () => Taro.navigateTo({ url: '/pages/interests/interests' });
  const goRecommend = () => {
    if (interestTags.length < MIN_INTEREST_TAGS) {
      Taro.showToast({ title: `再选 ${MIN_INTEREST_TAGS - interestTags.length} 个标签，灵感更准`, icon: 'none' });
      return;
    }
    Taro.navigateTo({
      url: `/pages/recommend/result?tags=${encodeURIComponent(interestTags.join(','))}`
    });
  };
  const goBlindbox = () => Taro.navigateTo({ url: '/pages/blindbox/draw' });
  const goTemplate = (key: TemplateKey) =>
    Taro.navigateTo({ url: `/pages/trip/create?template=${key}` });

  // 预设标签带专属图标；自定义标签回退通用 tag 图标（AGENTS 1.4 禁 emoji）
  const previewTags = interestTags
    .slice(0, 6)
    .map((t) => INTEREST_TAGS.find((x) => x.label === t) || { label: t, icon: 'tag' as IconName });

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.headerTitle}>发现</Text>
        <Text className={styles.headerSub}>灵感不合拍，就交给运气</Text>
      </View>

      {/* 兴趣标签 */}
      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>兴趣标签</Text>
          <View
            className={styles.cardLink}
            onClick={goInterests}
          >
            <Text>编辑</Text>
            <Icon name='chevron-right' size={22} color='#B98E5F' />
          </View>
        </View>
        <View className={styles.chipWrap}>
          {previewTags.length > 0 ? (
            previewTags.map((t) => (
              <Tag key={t.label} label={t.label} icon={t.icon} readonly />
            ))
          ) : (
            <Text className={styles.hint}>还没选标签，先告诉你的旅行口味吧</Text>
          )}
        </View>
      </View>

      {/* 兴趣推荐 */}
      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>兴趣推荐</Text>
          <Text className={styles.cardBadge}>AI</Text>
        </View>
        <Text className={styles.cardDesc}>
          根据你的兴趣标签，推荐 5 个真实存在、值得出发的目的地
        </Text>
        <View className={styles.recommendBtn} onClick={goRecommend}>
          <Text className={styles.recommendText}>获取推荐</Text>
        </View>
      </View>

      {/* 盲盒 */}
      <View className={styles.blindboxCard}>
        <Icon name='gift' size={160} color='#FFFFFF' className={styles.blindboxDecor} />
        <Text className={styles.blindboxTitle}>旅游盲盒</Text>
        <Text className={styles.blindboxDesc}>
          三个盒子，一个目的地。预算、天数与季节你说了算，剩下的交给惊喜
        </Text>
        <View className={styles.blindboxBtn} onClick={goBlindbox}>
          <Text className={styles.blindboxBtnText}>抽一个盲盒</Text>
        </View>
      </View>

      {/* 校园场景快建 */}
      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>校园出行场景</Text>
          <Text className={styles.cardBadge}>模板</Text>
        </View>
        <View className={styles.tplGrid}>
          {CAMPUS_TRIP_TEMPLATES.map((tpl) => (
            <View
              key={tpl.key}
              className={styles.tplCard}
              onClick={() => goTemplate(tpl.key)}
            >
              <View className={styles.tplIcon}>
                <Icon name={tpl.icon} size={28} color='#2E4B3F' />
              </View>
              <View className={styles.tplBody}>
                <Text className={styles.tplLabel}>{tpl.label}</Text>
                <Text className={styles.tplDesc}>{tpl.desc}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      <Text className={styles.notice}>盲盒结果为灵感推荐，不构成消费承诺</Text>
    </View>
  );
};

export default DiscoverPage;
