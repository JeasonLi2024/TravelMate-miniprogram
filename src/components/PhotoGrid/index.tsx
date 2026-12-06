import React from 'react';
import { Image, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import Icon from '@/components/Icon';
import styles from './index.module.scss';

interface Props {
  /** 图片地址列表（fileID 或 url，≤9） */
  photos: string[];
  max?: number;
  cols?: 3 | 4;
  onRemove?: (index: number) => void;
  /** 预览前刷新临时链接的钩子（weapp 用） */
  beforePreview?: (urls: string[]) => Promise<string[]>;
}

const PhotoGrid: React.FC<Props> = ({
  photos,
  max = 9,
  cols = 3,
  onRemove,
  beforePreview
}) => {
  if (!photos.length) return null;
  const list = photos.slice(0, max);

  const handlePreview = async (index: number) => {
    let urls = list;
    if (beforePreview) {
      try {
        urls = await beforePreview(list);
      } catch {
        /* 用原地址 */
      }
    }
    Taro.previewImage({ current: urls[index], urls });
  };

  return (
    <View className={classnames(styles.grid, styles[`cols${cols}`])}>
      {list.map((src, i) => (
        <View key={i} className={styles.cell}>
          <Image
            className={styles.img}
            src={src}
            mode='aspectFill'
            onClick={() => handlePreview(i)}
          />
          {onRemove && (
            <View
              className={styles.remove}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(i);
              }}
            >
              <Icon name='close' size={24} color='#FFFFFF' />
            </View>
          )}
        </View>
      ))}
    </View>
  );
};

export default PhotoGrid;
