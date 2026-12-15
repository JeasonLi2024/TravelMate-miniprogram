import React from 'react';
import { View, Text, Image } from '@tarojs/components';
import StatusBadge from '@/components/StatusBadge';
import Icon, { type IconName } from '@/components/Icon';
import { formatDateRange, diffDays } from '@/utils/format';
import { tripCover, findCampusTemplate } from '@/utils/constants';
import type { Trip } from '@/types';
import styles from './index.module.scss';

interface Props {
  trip: Trip;
  onClick?: (trip: Trip) => void;
  /** 待办徽章（如「背包 N 项待准备」） */
  badge?: { icon?: IconName; text: string };
}

const TripCard: React.FC<Props> = ({ trip, onClick, badge }) => {
  const cover = tripCover(trip.destination.city, trip.title.length);
  const days = diffDays(trip.startDate, trip.endDate);
  const sceneTpl = findCampusTemplate(trip.sourceType, trip.sourceRefId);

  return (
    <View className={styles.card} onClick={() => onClick?.(trip)}>
      <View className={styles.coverWrap}>
        <Image className={styles.cover} src={cover} mode='aspectFill' />
        <View className={styles.coverMask} />
        {sceneTpl && (
          <View className={styles.sceneBadge}>
            <Icon name={sceneTpl.icon} size={22} color='#FFFFFF' />
            <Text className={styles.sceneBadgeText}>{sceneTpl.label}</Text>
          </View>
        )}
      </View>
      <View className={styles.body}>
        <View className={styles.titleRow}>
          <Text className={styles.title}>{trip.title}</Text>
          <StatusBadge status={trip.status} />
        </View>
        <View className={styles.meta}>
          <View className={styles.metaRow}>
            <Icon name='pin' size={24} color='#8B857A' />
            <Text className={styles.metaText}>
              {trip.destination.city} · {days}天
            </Text>
          </View>
          <View className={styles.metaRow}>
            <Icon name='calendar' size={24} color='#8B857A' />
            <Text className={styles.metaText}>{formatDateRange(trip.startDate, trip.endDate)}</Text>
          </View>
        </View>
        {badge && (
          <View className={styles.badge}>
            {badge.icon && <Icon name={badge.icon} size={22} color='#B98E5F' />}
            <Text className={styles.badgeText}>{badge.text}</Text>
          </View>
        )}
        <View className={styles.footer}>
          <View className={styles.avatars}>
            {(trip.memberAvatars || []).slice(0, 4).map((a, i) => (
              <Image key={i} className={styles.avatar} src={a} />
            ))}
          </View>
          <Text className={styles.memberCount}>
            {trip.memberCount || trip.memberOpenids.length} 位搭子
          </Text>
        </View>
      </View>
    </View>
  );
};

export default TripCard;
