import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Input, Image, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Empty from '@/components/Empty';
import { callFunction } from '@/services/cloud';
import { VOTE_POLL_INTERVAL } from '@/utils/constants';
import styles from './index.module.scss';

/** item_comments 集合行（本地最小契约；类型层由并行任务负责，不依赖 types/index.ts） */
export interface ItemCommentRow {
  _id: string;
  tripId: string;
  itineraryId: string;
  _openid?: string;
  text: string;
  createdAt?: string;
  nickname?: string;
  avatarUrl?: string;
}

interface Props {
  /** 受控显隐（父级条件渲染，关闭即卸载并停止轮询） */
  visible: boolean;
  tripId: string;
  itineraryId: string;
  /** 点位名（头部摘要展示） */
  poiName?: string;
  onClose: () => void;
  /** 评论发布成功后回调（父级刷新行内评论数角标） */
  onAdded?: () => void;
}

const MAX_LEN = 200;

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / M月D日 */
const relativeTime = (iso?: string): string => {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)}天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

/** 点位评论半屏抽屉（R5 §6.3）：列表 + 发布，打开期间 10s 轮询（与动态流同源） */
const CommentSheet: React.FC<Props> = ({
  visible,
  tripId,
  itineraryId,
  poiName,
  onClose,
  onAdded
}) => {
  const [comments, setComments] = useState<ItemCommentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  /** 拉取评论列表（升序）；silent 轮询失败不打断已有内容 */
  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const list = await callFunction<ItemCommentRow[]>('trips', {
          action: 'listComments',
          payload: { itineraryId }
        });
        setComments(Array.isArray(list) ? list : []);
        setLoadFailed(false);
      } catch (e) {
        console.error('[CommentSheet.listComments]', e);
        if (!silent) setLoadFailed(true);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [itineraryId]
  );

  // 打开期间 10s 轮询；关闭（卸载）时清理定时器
  useEffect(() => {
    if (!visible) return;
    load();
    const timer = setInterval(() => load(true), VOTE_POLL_INTERVAL);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, itineraryId, load]);

  const submit = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    try {
      // 敏感文本被 msgSecCheck 拒绝时 callFunction 抛出 code:1 文案，由 catch 提示
      await callFunction('trips', {
        action: 'addComment',
        payload: { tripId, itineraryId, text: value }
      });
      setText('');
      Taro.showToast({ title: '已发布', icon: 'success' });
      onAdded?.();
      load(true);
    } catch (e: any) {
      console.error('[CommentSheet.addComment]', e);
      Taro.showToast({ title: e?.message || '发布失败', icon: 'none' });
    } finally {
      setSending(false);
    }
  };

  if (!visible) return null;

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='edit' size={32} color='#2E4B3F' />
            <Text className={styles.title}>点位评论</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        {/* 点位摘要行 */}
        <View className={styles.targetCard}>
          <Icon name='pin' size={26} color='#B98E5F' />
          <Text className={styles.targetName} numberOfLines={1}>
            {poiName || '行程点位'}
          </Text>
        </View>

        {/* 评论列表（10s 轮询刷新） */}
        <ScrollView scrollY className={styles.list}>
          {loading && comments.length === 0 && (
            <Text className={styles.listStatus}>正在加载评论…</Text>
          )}
          {loadFailed && comments.length === 0 && (
            <View className={styles.retryRow} onClick={() => load()}>
              <Text className={styles.retryText}>评论加载失败，点按重试</Text>
            </View>
          )}
          {!loading && !loadFailed && comments.length === 0 && (
            <Empty
              icon='edit'
              title='还没有评论'
              desc='集合时间、抢票提醒、攻略贴士都可以留在这里'
            />
          )}
          {comments.map((c) => (
            <View key={c._id} className={styles.commentRow}>
              <Image className={styles.avatar} src={c.avatarUrl || ''} />
              <View className={styles.cBody}>
                <View className={styles.cHead}>
                  <Text className={styles.nickname}>{c.nickname || '搭子'}</Text>
                  <Text className={styles.time}>{relativeTime(c.createdAt)}</Text>
                </View>
                <Text className={styles.cText}>{c.text}</Text>
              </View>
            </View>
          ))}
        </ScrollView>

        {/* 发布行：≤200 字，回车或点按发送 */}
        <View className={styles.inputRow}>
          <View className={styles.inputBox}>
            <Input
              className={styles.input}
              value={text}
              maxlength={MAX_LEN}
              placeholder='说点什么…（≤200 字）'
              placeholderClass={styles.inputPlaceholder}
              confirmType='send'
              onInput={(e) => setText(e.detail.value)}
              onConfirm={submit}
            />
          </View>
          <View className={styles.sendBtn}>
            <Button type='primary' size='sm' loading={sending} onClick={submit}>
              发送
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
};

export default CommentSheet;
