import React from 'react';
import { View, Text } from '@tarojs/components';
import Icon, { type IconName } from '@/components/Icon';
import styles from './index.module.scss';

interface Props {
  /** 空态图标（IconName；缺省行李箱——AGENTS 1.4 禁 emoji） */
  icon?: IconName;
  title: string;
  desc?: string;
  actionText?: string;
  onAction?: () => void;
  /** 次级动作（如首页空态的双按钮） */
  secondaryText?: string;
  onSecondary?: () => void;
}

const Empty: React.FC<Props> = ({
  icon,
  title,
  desc,
  actionText,
  onAction,
  secondaryText,
  onSecondary
}) => {
  return (
    <View className={styles.wrap}>
      <View className={styles.iconWrap}>
        <Icon name={icon || 'suitcase'} size={96} color='#B98E5F' />
      </View>
      <Text className={styles.title}>{title}</Text>
      {desc && <Text className={styles.desc}>{desc}</Text>}
      {(actionText || secondaryText) && (
        <View className={styles.actions}>
          {actionText && (
            <View className={styles.primaryBtn} onClick={onAction}>
              <Text className={styles.primaryText}>{actionText}</Text>
            </View>
          )}
          {secondaryText && (
            <View className={styles.ghostBtn} onClick={onSecondary}>
              <Text className={styles.ghostText}>{secondaryText}</Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
};

export default Empty;
