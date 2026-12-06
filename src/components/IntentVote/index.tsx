import React from 'react';
import { View, Text } from '@tarojs/components';
import Icon from '@/components/Icon';
import type { IconName } from '@/components/Icon';
import type { VoteIntent } from '@/types';
import styles from './index.module.scss';

/** 四向意向定义（顺序固定：超级想去 → 想去 → 不想 → 不参与；图标取自统一图标库，不用 emoji） */
const INTENT_ITEMS: { intent: VoteIntent; label: string; icon: IconName }[] = [
  { intent: 2, label: '超级想去', icon: 'star-fill' },
  { intent: 1, label: '想去', icon: 'star' },
  { intent: -1, label: '不想', icon: 'close' },
  { intent: -2, label: '不参与', icon: 'minus' }
];

interface Props {
  /** 当前意向（0 = 未表态；-2～2 之外的值视为未表态） */
  value?: VoteIntent | 0;
  /** 是否只读（投票截止后） */
  disabled?: boolean;
  /** 意向变更；再点一次当前意向可取消表态（回传 0） */
  onChange?: (intent: VoteIntent | 0) => void;
}

const IntentVote: React.FC<Props> = ({ value = 0, disabled = false, onChange }) => {
  const handleTap = (intent: VoteIntent) => {
    if (disabled) return;
    if (onChange) onChange(value === intent ? 0 : intent);
  };

  return (
    <View className={styles.grid}>
      {INTENT_ITEMS.map((item) => {
        const active = value === item.intent;
        return (
          <View
            key={item.intent}
            className={`${styles.cell} ${active ? styles.cellActive : ''} ${
              disabled ? styles.cellDisabled : ''
            }`}
            onClick={() => handleTap(item.intent)}
          >
            {/* 图标色：选中白 / 未表态灰褐（与 $color-text-secondary 同值） */}
            <Icon name={item.icon} size={24} color={active ? '#FFFFFF' : '#8B857A'} />
            <Text className={active ? styles.cellTextActive : styles.cellText}>
              {item.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

export default IntentVote;
