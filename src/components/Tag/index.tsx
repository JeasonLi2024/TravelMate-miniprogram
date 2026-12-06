import React from 'react';
import { Text, View } from '@tarojs/components';
import classnames from 'classnames';
import Icon, { type IconName } from '@/components/Icon';
import styles from './index.module.scss';

interface Props {
  label: string;
  /** 图标（替代旧 emoji 字段；AGENTS 1.4 禁 emoji） */
  icon?: IconName;
  /** selected：选中态（墨绿底白字）；default：可点；readonly：静态展示 */
  selected?: boolean;
  readonly?: boolean;
  size?: 'md' | 'sm';
  /** block：撑满网格列宽并内容居中（三列对齐布局用，AGENTS 1.3） */
  block?: boolean;
  /** onRemove：提供后渲染右侧删除按钮（自定义标签管理），点击不冒泡到标签本身 */
  onRemove?: () => void;
  onClick?: () => void;
}

const Tag: React.FC<Props> = ({
  label,
  icon,
  selected = false,
  readonly = false,
  size = 'md',
  block = false,
  onRemove,
  onClick
}) => {
  return (
    <View
      className={classnames(
        styles.tag,
        styles[size],
        selected && styles.selected,
        readonly && styles.readonly,
        block && styles.block
      )}
      onClick={readonly ? undefined : onClick}
    >
      {icon && (
        <Icon
          name={icon}
          size={24}
          color={selected ? '#FFFFFF' : readonly ? '#8B857A' : '#2E4B3F'}
          className={styles.icon}
        />
      )}
      <Text className={styles.label}>{label}</Text>
      {onRemove && (
        <View
          className={styles.remove}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <Icon
            name='close'
            size={20}
            color={selected ? '#FFFFFF' : '#8B857A'}
            className={styles.removeIcon}
          />
        </View>
      )}
    </View>
  );
};

export default Tag;
