import React from 'react';
import { View, Text } from '@tarojs/components';
import classnames from 'classnames';
import Icon from '@/components/Icon';
import type { UserIdentity } from '@/types';
import styles from './index.module.scss';

export interface MemberNameProps {
  /** 成员或发起人昵称 */
  nickname: string;
  /** 自主选择身份：为 'student' 时在昵称右侧紧凑渲染学位帽图标 */
  identity?: UserIdentity;
  /** 图标尺寸（单位 rpx），默认 28 */
  iconSize?: number;
  /** 图标颜色，默认品牌墨绿 #2E4B3F */
  iconColor?: string;
  className?: string;
  textClassName?: string;
}

/**
 * 全站统一成员昵称展示：
 * 严禁输出「在校生」文字或虚假认证标签，学生身份统一在昵称右侧渲染线性 graduation 图标。
 */
const MemberName: React.FC<MemberNameProps> = ({
  nickname,
  identity,
  iconSize = 28,
  iconColor = '#2E4B3F',
  className,
  textClassName
}) => {
  return (
    <View className={classnames(styles.wrap, className)}>
      <Text className={classnames(styles.name, textClassName)}>{nickname}</Text>
      {identity === 'student' && (
        <View className={styles.iconSlot}>
          <Icon name='graduation' size={iconSize} color={iconColor} />
        </View>
      )}
    </View>
  );
};

export default MemberName;
