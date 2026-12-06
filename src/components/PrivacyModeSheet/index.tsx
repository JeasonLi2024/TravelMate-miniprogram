import React, { useEffect, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import Icon, { type IconName } from '@/components/Icon';
import { callFunction } from '@/services/cloud';
import styles from './index.module.scss';

export type LocationPrivacyMode = 'exact' | 'approx' | 'hidden';

interface Props {
  /** 受控显隐 */
  visible: boolean;
  tripId: string;
  /** 当前隐私态（trip.memberPrivacy.<me>，缺省 exact） */
  current?: { mode?: LocationPrivacyMode; hiddenUntil?: string };
  onClose: () => void;
}

const OPTIONS: {
  mode: LocationPrivacyMode;
  name: string;
  desc: string;
  icon: IconName;
}[] = [
  { mode: 'exact', name: '精确位置', desc: '向同行搭子展示你的实时精确坐标', icon: 'target' },
  { mode: 'approx', name: '仅显示到区县', desc: '坐标模糊到约 1 公里范围，只展示区县级位置', icon: 'map' },
  { mode: 'hidden', name: '隐身 24 小时', desc: '24 小时内不汇报位置，到期自动恢复精确', icon: 'clock' }
];

/** 隐身剩余时间（一行状态说明；已过期返回空串） */
function hiddenRemainText(hiddenUntil?: string): string {
  if (!hiddenUntil) return '';
  const ms = new Date(hiddenUntil).getTime() - Date.now();
  if (!(ms > 0)) return '';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0
    ? `隐身中 · 剩余约 ${h} 小时 ${m} 分后自动恢复`
    : `隐身中 · 剩余约 ${m} 分钟后自动恢复`;
}

/** 位置隐私三态半屏抽屉（R5 §5.7；结构对齐 ReportDrawer） */
const PrivacyModeSheet: React.FC<Props> = ({ visible, tripId, current, onClose }) => {
  const [selected, setSelected] = useState<LocationPrivacyMode>('exact');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const mode = current?.mode;
    setSelected(mode === 'approx' || mode === 'hidden' ? mode : 'exact');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;

  const remainText = current?.mode === 'hidden' ? hiddenRemainText(current?.hiddenUntil) : '';

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      // api.ts 由并行任务维护，这里直接走 callFunction
      await callFunction('trips', {
        action: 'updateLocationPrivacy',
        payload: { tripId, mode: selected }
      });
      Taro.showToast({ title: '已更新', icon: 'success' });
      onClose();
    } catch (e: any) {
      console.error('[PrivacyModeSheet.submit]', e);
      Taro.showToast({ title: e?.message || '设置失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='shield' size={32} color='#2E4B3F' />
            <Text className={styles.title}>位置隐私</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        {/* 当前状态（隐身时展示剩余时间） */}
        {remainText ? (
          <View className={styles.statusLine}>
            <Icon name='clock' size={24} color='#8A6B3F' />
            <Text className={styles.statusText}>{remainText}</Text>
          </View>
        ) : null}

        <Text className={styles.fieldLabel}>位置可见粒度</Text>
        <View className={styles.optionList}>
          {OPTIONS.map((o) => {
            const on = selected === o.mode;
            return (
              <View
                key={o.mode}
                className={`${styles.option} ${on ? styles.optionOn : ''}`}
                onClick={() => setSelected(o.mode)}
              >
                <Icon name={o.icon} size={36} color={on ? '#2E4B3F' : '#8B857A'} />
                <View className={styles.optionBody}>
                  <Text className={`${styles.optionName} ${on ? styles.optionNameOn : ''}`}>
                    {o.name}
                  </Text>
                  <Text className={styles.optionDesc}>{o.desc}</Text>
                </View>
                {on ? (
                  <Icon name='check' size={30} color='#2E4B3F' />
                ) : (
                  <View className={styles.optionCircle} />
                )}
              </View>
            );
          })}
        </View>

        <View className={styles.actions}>
          <Button type='primary' size='md' block loading={submitting} onClick={submit}>
            确认
          </Button>
        </View>

        <Text className={styles.foot}>仅对本次出行的行中位置共享生效，可随时回来修改</Text>
      </View>
    </View>
  );
};

export default PrivacyModeSheet;
