import React from 'react';
import { Image } from '@tarojs/components';
import classnames from 'classnames';
import { ICON_PATHS, type IconName } from './icons';
import styles from './index.module.scss';

export type { IconName } from './icons';
export { ICON_NAMES } from './icons';

export interface IconProps {
  /** 图标名称，见 ICON_NAMES */
  name: IconName;
  /** 尺寸，单位 rpx，默认 32 */
  size?: number;
  /** 描边颜色，默认品牌墨绿 */
  color?: string;
  className?: string;
  /** 按下/选中反馈（缩放 + 轻微旋转） */
  active?: boolean;
  style?: React.CSSProperties;
}

/** 已编码的 data-URI 缓存：key = `${name}|${color}`，避免重复 encode */
const SRC_CACHE = new Map<string, string>();

const buildSrc = (name: IconName, color: string): string => {
  const key = `${name}|${color}`;
  const cached = SRC_CACHE.get(key);
  if (cached) return cached;

  const body = (ICON_PATHS[name] || '').replace(/currentColor/g, color);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none">' +
    body +
    '</svg>';
  const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  SRC_CACHE.set(key, src);
  return src;
};

const isH5 = process.env.TARO_ENV === 'h5';
const toUnit = (rpx: number): string =>
  isH5 ? `${(rpx / 37.5).toFixed(5)}rem` : `${rpx}rpx`;

const Icon: React.FC<IconProps> = ({
  name,
  size = 32,
  color = '#2E4B3F',
  className,
  active = false,
  style
}) => {
  const dim = toUnit(size);
  return (
    <Image
      className={classnames(styles.icon, active && styles.active, className)}
      src={buildSrc(name, color)}
      mode='aspectFit'
      style={{
        width: dim,
        height: dim,
        verticalAlign: 'middle',
        ...style
      }}
    />
  );
};

export default Icon;
