import React from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { discardUploadQueue, flushUploadQueue, useUploadQueueStore } from '@/stores/uploadQueue';
import styles from './index.module.scss';

/**
 * 时间轴顶部的「待上传打卡」提示条（AGENTS 1.8 的可辨识降级态）。
 * 离线 / 弱网下没提交成功的打卡会进入本地队列，在这里显示并提供「重试 / 丢弃」。
 * 队列为空时不渲染。
 */
const UploadQueueBanner: React.FC = () => {
  const queue = useUploadQueueStore((s) => s.queue);
  const flushing = useUploadQueueStore((s) => s.flushing);
  const retryFailed = useUploadQueueStore((s) => s.retryFailed);

  if (queue.length === 0) return null;

  const failedCount = queue.filter((it) => it.status === 'failed').length;

  const onRetry = () => {
    // failed 项复位为 pending 后立即续传
    retryFailed();
    void flushUploadQueue();
  };

  const onDiscard = () => {
    Taro.showModal({
      title: '丢弃待上传打卡',
      content: `将丢弃 ${queue.length} 条尚未提交的打卡，照片一并删除，无法恢复。`,
      confirmText: '丢弃',
      confirmColor: '#C25B4E', // 与 $color-error 同值（原生弹窗无法引用 SCSS 变量）
      success: (res) => {
        if (res.confirm) discardUploadQueue();
      }
    });
  };

  let desc = '网络恢复后自动提交';
  if (flushing) {
    desc = '正在上传…';
  } else if (failedCount > 0) {
    desc = `其中 ${failedCount} 条多次上传失败，可重试或丢弃`;
  }

  return (
    <View className={styles.banner}>
      <View className={styles.info}>
        <View className={styles.titleRow}>
          {/* color 与 $color-accent 同值（Icon 组件属性无法引用 SCSS 变量） */}
          <Icon name='arrow-up' size={32} color='#B98E5F' />
          <Text className={styles.title}>{queue.length} 条打卡待上传</Text>
        </View>
        <Text className={styles.desc}>{desc}</Text>
      </View>
      {/* 续传期间两个按钮都禁用；进度由上方「正在上传…」文案体现 */}
      <View className={styles.actions}>
        <Button size='sm' type='secondary' disabled={flushing} onClick={onRetry}>
          重试
        </Button>
        <Button size='sm' type='danger' disabled={flushing} onClick={onDiscard}>
          丢弃
        </Button>
      </View>
    </View>
  );
};

export default UploadQueueBanner;
