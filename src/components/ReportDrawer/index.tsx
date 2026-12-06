import React, { useState } from 'react';
import { View, Text, Textarea } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { reportApi, userApi } from '@/services/api';
import { REPORT_REASONS, type ReportReason, type ReportTarget, type ReportTargetType } from '@/types/report';
import styles from './index.module.scss';

interface Props {
  /** 受控显隐 */
  visible: boolean;
  /** 举报目标（类型 + id + 展示名） */
  target: ReportTarget;
  onClose: () => void;
}

/** 对象类型展示名 */
const TYPE_LABELS: Record<ReportTargetType, string> = {
  user: '成员',
  trip: '出行',
  checkin: '打卡',
  vote: '投票',
  comment: '评论'
};

const DETAIL_MAX_LEN = 200;

/** 举报半屏抽屉：原因单选 + 补充说明；对象为成员时可顺手拉黑（R5 §5.6） */
const ReportDrawer: React.FC<Props> = ({ visible, target, onClose }) => {
  const [reason, setReason] = useState<ReportReason>(REPORT_REASONS[0]);
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [blocking, setBlocking] = useState(false);

  if (!visible) return null;

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await reportApi.createReport({
        targetType: target.type,
        targetId: target.id,
        tripId: target.tripId,
        reason,
        detail: detail.trim()
      });
      Taro.showToast({ title: '已提交', icon: 'success' });
      onClose();
    } catch (e: any) {
      console.error('[ReportDrawer.submit]', e);
      Taro.showToast({ title: e?.message || '提交失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBlock = () => {
    Taro.showModal({
      title: '拉黑该用户',
      content: '拉黑后，TA 的打卡与位置将不再出现在你的动态流和地图中。',
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        setBlocking(true);
        try {
          await userApi.blockUser(target.id);
          Taro.showToast({ title: '已拉黑', icon: 'success' });
        } catch (e: any) {
          console.error('[ReportDrawer.blockUser]', e);
          Taro.showToast({ title: e?.message || '拉黑失败', icon: 'none' });
        } finally {
          setBlocking(false);
        }
      }
    });
  };

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='shield' size={32} color='#2E4B3F' />
            <Text className={styles.title}>举报</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        {/* 举报对象摘要行 */}
        <View className={styles.targetCard}>
          <Text className={styles.targetType}>{TYPE_LABELS[target.type]}</Text>
          <Text className={styles.targetName} numberOfLines={1}>
            {target.label}
          </Text>
        </View>

        {/* 原因单选 */}
        <Text className={styles.fieldLabel}>举报原因</Text>
        <View className={styles.reasonRow}>
          {REPORT_REASONS.map((r) => (
            <View
              key={r}
              className={`${styles.chip} ${reason === r ? styles.chipOn : ''}`}
              onClick={() => setReason(r)}
            >
              <Text className={`${styles.chipText} ${reason === r ? styles.chipTextOn : ''}`}>
                {r}
              </Text>
            </View>
          ))}
        </View>

        {/* 补充说明（≤200 字） */}
        <Text className={styles.fieldLabel}>补充说明（选填）</Text>
        <View className={styles.detailBox}>
          <Textarea
            className={styles.detailArea}
            value={detail}
            maxlength={DETAIL_MAX_LEN}
            placeholder='补充遇到的问题，帮助管理员更快处理'
            placeholderClass={styles.detailPlaceholder}
            onInput={(e) => setDetail(e.detail.value.slice(0, DETAIL_MAX_LEN))}
          />
          <Text className={styles.detailCount}>
            {detail.length}/{DETAIL_MAX_LEN}
          </Text>
        </View>

        <View className={styles.actions}>
          <Button type='primary' size='md' block loading={submitting} onClick={submit}>
            提交举报
          </Button>
          {target.type === 'user' && (
            <View className={styles.blockWrap}>
              <Button type='danger' size='md' block loading={blocking} onClick={handleBlock}>
                拉黑该用户
              </Button>
            </View>
          )}
        </View>

        <Text className={styles.foot}>举报提交后由平台管理员处理，滥用举报会被限制使用</Text>
      </View>
    </View>
  );
};

export default ReportDrawer;
