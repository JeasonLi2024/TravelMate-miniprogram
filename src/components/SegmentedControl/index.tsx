import { View, Text } from '@tarojs/components';
import classnames from 'classnames';
import Icon, { type IconName } from '@/components/Icon';
import styles from './index.module.scss';

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  badge?: string | number;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/**
 * 方案二 · 现代轻盈 UI Kit 分段控制器：
 * 通透底槽 + 激活态纯白浮片与轻投影，支持可选线性图标与数量角标。
 */
function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  className
}: SegmentedControlProps<T>) {
  return (
    <View className={classnames(styles.track, className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <View
            key={opt.value}
            className={classnames(styles.item, active && styles.active)}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
          >
            {opt.icon && (
              <Icon
                name={opt.icon}
                size={28}
                color={active ? '#2E4B3F' : '#8B857A'}
              />
            )}
            <Text className={classnames(styles.label, active && styles.labelActive)}>
              {opt.label}
            </Text>
            {opt.badge !== undefined && opt.badge !== '' && (
              <Text className={classnames(styles.badge, active && styles.badgeActive)}>
                {opt.badge}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

export default SegmentedControl;
