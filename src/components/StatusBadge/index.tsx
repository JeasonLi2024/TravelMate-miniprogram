import React from 'react';
import { Text } from '@tarojs/components';
import { TRIP_STATUS_META } from '@/utils/constants';
import styles from './index.module.scss';

interface Props {
  status: 'planning' | 'voting' | 'ongoing' | 'finished';
}

const StatusBadge: React.FC<Props> = ({ status }) => {
  const meta = TRIP_STATUS_META[status] || TRIP_STATUS_META.planning;
  return (
    <Text
      className={styles.badge}
      style={{ color: meta.color, backgroundColor: meta.bg }}
    >
      {meta.label}
    </Text>
  );
};

export default StatusBadge;
