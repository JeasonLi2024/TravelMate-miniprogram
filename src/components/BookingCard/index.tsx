import React from 'react';
import { View, Text, Image } from '@tarojs/components';
import Icon, { type IconName } from '@/components/Icon';
import styles from './index.module.scss';

/** bookings 集合行（本地最小契约；类型层与管理页由并行任务负责，不依赖 types/index.ts） */
export interface BookingRow {
  _id: string;
  tripId: string;
  _openid?: string;
  kind: 'hotel' | 'transport' | 'ticket';
  title: string;
  /** 'YYYY-MM-DD HH:mm' */
  startAt: string;
  endAt?: string;
  confirmCode?: string;
  address?: string;
  poiName?: string;
  photos?: string[];
  note?: string;
  visibility?: string;
  createdAt?: string;
}

interface Props {
  booking: BookingRow;
}

/** 类型 → 图标与文案（AGENTS 1.4：统一 Icon，无 emoji） */
const KIND_META: Record<BookingRow['kind'], { label: string; icon: IconName }> = {
  hotel: { label: '住宿', icon: 'hotel' },
  transport: { label: '交通', icon: 'train' },
  ticket: { label: '门票', icon: 'ticket' }
};

/** 'YYYY-MM-DD HH:mm' → 'M/D HH:mm'（解析失败回退原文） */
const fmtDT = (raw: string): string => {
  const d = new Date(raw.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return raw;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
};

/** 票据卡片（R5 §6.2）：纯展示，时间轴与摘要处穿插 */
const BookingCard: React.FC<Props> = ({ booking }) => {
  const meta = KIND_META[booking.kind] || KIND_META.ticket;
  const photos = (booking.photos || []).slice(0, 3);
  const place = booking.address || booking.poiName;

  return (
    <View className={styles.card}>
      <View className={styles.head}>
        <View className={styles.kindBadge}>
          <Icon name={meta.icon} size={24} color='#8A6B3F' />
          <Text className={styles.kindText}>{meta.label}</Text>
        </View>
        <Text className={styles.title}>{booking.title}</Text>
      </View>

      <View className={styles.metaRow}>
        <Icon name='clock' size={22} color='#8B857A' />
        <Text className={styles.metaText}>
          {fmtDT(booking.startAt)}
          {booking.endAt ? ` – ${fmtDT(booking.endAt)}` : ''}
        </Text>
      </View>

      {booking.confirmCode && (
        <View className={styles.metaRow}>
          <Icon name='ticket' size={22} color='#8A6B3F' />
          <Text className={styles.codeText}>{booking.confirmCode}</Text>
        </View>
      )}

      {place && (
        <View className={styles.metaRow}>
          <Icon name='pin' size={22} color='#8B857A' />
          <Text className={styles.metaText} numberOfLines={1}>
            {place}
          </Text>
        </View>
      )}

      {booking.note && <Text className={styles.note}>{booking.note}</Text>}

      {photos.length > 0 && (
        <View className={styles.photoRow}>
          {photos.map((p, i) => (
            <Image key={`${i}`} className={styles.photo} src={p} mode='aspectFill' />
          ))}
        </View>
      )}
    </View>
  );
};

export default BookingCard;
