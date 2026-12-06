import React from 'react';
import { View, Text } from '@tarojs/components';
import classnames from 'classnames';
import Icon, { type IconName } from '@/components/Icon';
import styles from './index.module.scss';

interface Props {
  /** 语义类型 */
  type?: 'primary' | 'secondary' | 'accent' | 'danger';
  size?: 'lg' | 'md' | 'sm';
  /** 是否通栏 */
  block?: boolean;
  disabled?: boolean;
  loading?: boolean;
  /** 图标（可选，渲染在文字左侧；AGENTS 1.4） */
  icon?: IconName;
  onClick?: () => void;
  children: React.ReactNode;
}

/** 图标颜色随语义类型（与 .text 同色系） */
const ICON_COLOR_BY_TYPE: Record<string, string> = {
  primary: '#FFFFFF',
  secondary: '#2E4B3F',
  accent: '#FFFFFF',
  danger: '#FFFFFF'
};

/** 图标尺寸随按钮尺寸 */
const ICON_SIZE_BY_SIZE: Record<string, number> = {
  lg: 30,
  md: 26,
  sm: 22
};

const Button: React.FC<Props> = ({
  type = 'primary',
  size = 'md',
  block = false,
  disabled = false,
  loading = false,
  icon,
  onClick,
  children
}) => {
  return (
    <View
      className={classnames(
        styles.button,
        styles[type],
        styles[size],
        block && styles.block,
        disabled && styles.disabled
      )}
      onClick={() => {
        if (!disabled && !loading && onClick) onClick();
      }}
    >
      {loading && <View className={styles.spinner} />}
      <View className={styles.content}>
        {icon && !loading && (
          <Icon name={icon} size={ICON_SIZE_BY_SIZE[size] || 26} color={ICON_COLOR_BY_TYPE[type]} />
        )}
        <Text className={styles.text}>{children}</Text>
      </View>
    </View>
  );
};

export default Button;
