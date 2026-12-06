import React from 'react';
import { View, Text } from '@tarojs/components';
import Icon from '@/components/Icon';
import styles from './index.module.scss';

interface Props {
  title: string;
  subtitle?: string;
  actionText?: string;
  onAction?: () => void;
}

const SectionTitle: React.FC<Props> = ({ title, subtitle, actionText, onAction }) => {
  return (
    <View className={styles.wrap}>
      <View className={styles.left}>
        <Text className={styles.title}>{title}</Text>
        {subtitle && <Text className={styles.subtitle}>{subtitle}</Text>}
      </View>
      {actionText && (
        <View className={styles.action} onClick={onAction}>
          <Text className={styles.actionText}>{actionText}</Text>
          <Icon name='chevron-right' size={24} color='#B98E5F' />
        </View>
      )}
    </View>
  );
};

export default SectionTitle;
