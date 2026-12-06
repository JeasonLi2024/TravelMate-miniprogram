import React from 'react';
import { View, Text } from '@tarojs/components';
import classnames from 'classnames';
import styles from './index.module.scss';

interface Props {
  visible: boolean;
  /** 主标题 */
  title?: string;
  /** AI 生成阶段的滚动提示文案 */
  stages?: string[];
  /** 阶段轮播间隔 ms */
  interval?: number;
}

const LoadingMask: React.FC<Props> = ({
  visible,
  title = '灵感整理中',
  stages = [],
  interval = 2200
}) => {
  const [stageIdx, setStageIdx] = React.useState(0);

  React.useEffect(() => {
    if (!visible || stages.length <= 1) return;
    const timer = setInterval(() => {
      setStageIdx((i) => (i + 1) % stages.length);
    }, interval);
    return () => clearInterval(timer);
  }, [visible, stages.length, interval]);

  if (!visible) return null;

  return (
    <View className={styles.mask}>
      <View className={styles.card}>
        <View className={styles.compass}>
          <View className={styles.needle} />
          <View className={styles.ring} />
        </View>
        <Text className={styles.title}>{title}</Text>
        <View className={styles.dots}>
          <View className={classnames(styles.dot, styles.dot1)} />
          <View className={classnames(styles.dot, styles.dot2)} />
          <View className={classnames(styles.dot, styles.dot3)} />
        </View>
        {stages.length > 0 && (
          <Text className={styles.stage}>{stages[stageIdx]}</Text>
        )}
      </View>
    </View>
  );
};

export default LoadingMask;
