import React, { useState } from 'react';
import { View, Text, Input, Picker } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Icon from '@/components/Icon';
import dayjs from 'dayjs';
import { voteApi } from '@/services/api';
import { requestSubscribes } from '@/utils/subscribe';
import type { Vote } from '@/types';
import styles from './create.module.scss';

interface VoteOptionDraft {
  label: string;
  poiName?: string;
  lat?: number;
  lng?: number;
}

interface DateRowDraft {
  label: string;
  dateStart: string;
  dateEnd: string;
}

type VoteKindDraft = 'option' | 'date';

const emptyDateRow = (): DateRowDraft => ({ label: '', dateStart: '', dateEnd: '' });

/** 日期区间自动标签（同年省略年份；随选择自动生成，仍可手动改） */
const rangeLabel = (start: string, end: string) => {
  if (!start || !end) return '';
  const sd = dayjs(start);
  const ed = dayjs(end);
  if (!sd.isValid() || !ed.isValid()) return '';
  if (sd.year() === ed.year()) {
    return `${sd.format('M月D日')}–${ed.format('M月D日')}`;
  }
  return `${sd.format('YYYY年M月D日')}–${ed.format('YYYY年M月D日')}`;
};

const VoteCreatePage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';

  // 推荐候选预填（仅选项投票模式使用）
  let prefillOpt: VoteOptionDraft | null = null;
  try {
    if (router.params.prefill) {
      prefillOpt = JSON.parse(decodeURIComponent(router.params.prefill));
    }
  } catch {
    prefillOpt = null;
  }

  const [kind, setKind] = useState<VoteKindDraft>('option');
  const [title, setTitle] = useState('');
  const [options, setOptions] = useState<string[]>([
    prefillOpt?.label || '',
    ''
  ]);
  const [dateRows, setDateRows] = useState<DateRowDraft[]>([
    emptyDateRow(),
    emptyDateRow()
  ]);
  const [maxVotes, setMaxVotes] = useState(1);
  const [deadlineDate, setDeadlineDate] = useState(
    dayjs().add(2, 'day').format('YYYY-MM-DD')
  );
  const [deadlineTime, setDeadlineTime] = useState('20:00');
  const [submitting, setSubmitting] = useState(false);

  const setOption = (i: number, v: string) => {
    setOptions((prev) => prev.map((o, idx) => (idx === i ? v : o)));
  };

  const addOption = () => {
    if (options.length >= 6) {
      Taro.showToast({ title: '最多 6 个选项', icon: 'none' });
      return;
    }
    setOptions((prev) => [...prev, '']);
  };

  const removeOption = (i: number) => {
    if (options.length <= 2) {
      Taro.showToast({ title: '至少保留 2 个选项', icon: 'none' });
      return;
    }
    setOptions((prev) => prev.filter((_, idx) => idx !== i));
  };

  const setDateRowLabel = (i: number, v: string) => {
    setDateRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, label: v } : r)));
  };

  /** 选日期时若标签为空或仍是旧的自动标签，则跟随新区间重新生成 */
  const setDateRange = (i: number, field: 'dateStart' | 'dateEnd', v: string) => {
    setDateRows((prev) => {
      const old = prev[i];
      const next = prev.map((r, idx) => (idx === i ? { ...r, [field]: v } : r));
      const row = next[i];
      const prevAuto = rangeLabel(old.dateStart, old.dateEnd);
      if (!row.label || row.label === prevAuto) {
        next[i] = { ...row, label: rangeLabel(row.dateStart, row.dateEnd) };
      }
      return next;
    });
  };

  const addDateRow = () => {
    if (dateRows.length >= 6) {
      Taro.showToast({ title: '最多 6 个日期段', icon: 'none' });
      return;
    }
    setDateRows((prev) => [...prev, emptyDateRow()]);
  };

  const removeDateRow = (i: number) => {
    if (dateRows.length <= 2) {
      Taro.showToast({ title: '至少保留 2 个日期段', icon: 'none' });
      return;
    }
    setDateRows((prev) => prev.filter((_, idx) => idx !== i));
  };

  const onSubmit = async () => {
    // 订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过）
    await requestSubscribes(['voteClosed']);
    // 守卫：本页 tripId 来自路由参数，脱离行程入口打开时无法发起（避免「参数不完整」死胡同）
    if (!tripId) {
      Taro.showToast({ title: '请从行程详情发起投票', icon: 'none' });
      return;
    }
    if (!title.trim()) {
      Taro.showToast({ title: '写个投票主题', icon: 'none' });
      return;
    }
    if (kind === 'date') {
      const filled = dateRows.filter((r) => r.dateStart && r.dateEnd);
      if (filled.length < 2) {
        Taro.showToast({ title: '至少 2 个完整日期段', icon: 'none' });
        return;
      }
      for (const r of filled) {
        if (r.dateStart > r.dateEnd) {
          Taro.showToast({ title: '有日期段开始晚于结束', icon: 'none' });
          return;
        }
      }
    } else {
      const validCount = options.filter((o) => o.trim()).length;
      if (validCount < 2) {
        Taro.showToast({ title: '至少 2 个有效选项', icon: 'none' });
        return;
      }
    }
    const deadline = dayjs(`${deadlineDate} ${deadlineTime}`).toISOString();
    setSubmitting(true);
    try {
      let created: Vote;
      if (kind === 'date') {
        const dateOptions = dateRows
          .filter((r) => r.dateStart && r.dateEnd)
          .map((r) => ({
            label: (r.label.trim() || rangeLabel(r.dateStart, r.dateEnd)).slice(0, 20),
            dateStart: r.dateStart,
            dateEnd: r.dateEnd
          }));
        created = await voteApi.createVote({
          tripId,
          title: title.trim(),
          kind: 'date',
          options: dateOptions,
          maxVotesPerUser: maxVotes,
          deadline
        });
      } else {
        // babel 对三元分支里的对象字面量可能报 Unexpected token，这里用 if/else 组装
        const validOptions = options
          .map((label, i) => {
            const opt: {
              label: string;
              poiName?: string;
              lat?: number;
              lng?: number;
            } = { label: label.trim() };
            if (i === 0 && prefillOpt) {
              if (prefillOpt.poiName) opt.poiName = prefillOpt.poiName;
              if (typeof prefillOpt.lat === 'number') opt.lat = prefillOpt.lat;
              if (typeof prefillOpt.lng === 'number') opt.lng = prefillOpt.lng;
            }
            return opt;
          })
          .filter((o) => o.label);
        created = await voteApi.createVote({
          tripId,
          title: title.trim(),
          kind: 'option',
          options: validOptions,
          maxVotesPerUser: maxVotes,
          deadline
        });
      }
      Taro.showToast({ title: '投票已发起', icon: 'success' });
      setTimeout(() => {
        Taro.redirectTo({
          url: `/pages/vote/detail?voteId=${created._id}&tripId=${tripId}`
        });
      }, 500);
    } catch (e: any) {
      console.error('[vote/create] createVote failed', e);
      Taro.showToast({ title: e?.message || '发起失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className={styles.page}>
      <View className={styles.section}>
        <Text className={styles.label}>投票类型</Text>
        <View className={styles.modeRow}>
          <View
            className={`${styles.modeChip} ${kind === 'option' ? styles.modeChipActive : ''}`}
            onClick={() => setKind('option')}
          >
            <Icon name='vote' size={26} color={kind === 'option' ? '#FFFFFF' : '#8B857A'} />
            <Text className={kind === 'option' ? styles.modeChipTextActive : styles.modeChipText}>
              选项投票
            </Text>
          </View>
          <View
            className={`${styles.modeChip} ${kind === 'date' ? styles.modeChipActive : ''}`}
            onClick={() => setKind('date')}
          >
            <Icon name='calendar' size={26} color={kind === 'date' ? '#FFFFFF' : '#8B857A'} />
            <Text className={kind === 'date' ? styles.modeChipTextActive : styles.modeChipText}>
              日期投票
            </Text>
          </View>
        </View>
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>投票主题</Text>
        <View className={styles.inputWrap}>
          <Input
            className={styles.input}
            placeholder={kind === 'date' ? '如：哪几天出发' : '如：去哪座城 / 住宿选哪儿'}
            placeholderClass={styles.placeholder}
            value={title}
            maxlength={20}
            onInput={(e) => setTitle(e.detail.value)}
          />
        </View>
      </View>

      {kind === 'option' && (
        <View className={styles.section}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>投票选项</Text>
            <View className={styles.labelAction} onClick={addOption}>
              <Icon name='plus' size={24} color='#B98E5F' />
              <Text>添加选项</Text>
            </View>
          </View>
          {options.map((o, i) => (
            <View key={i} className={styles.optionRow}>
              <Text className={styles.optionIndex}>{i + 1}</Text>
              <View className={styles.optionInputWrap}>
                <Input
                  className={styles.input}
                  placeholder={`选项 ${i + 1}${i === 0 && prefillOpt ? '（已填入推荐候选）' : ''}`}
                  placeholderClass={styles.placeholder}
                  value={o}
                  maxlength={20}
                  onInput={(e) => setOption(i, e.detail.value)}
                />
              </View>
              <View className={styles.optionRemove} onClick={() => removeOption(i)}>
                <Icon name='close' size={24} color='#C25B4E' />
              </View>
            </View>
          ))}
        </View>
      )}

      {kind === 'date' && (
        <View className={styles.section}>
          <View className={styles.labelRow}>
            <Text className={styles.label}>候选日期段（2–6 个）</Text>
            <View className={styles.labelAction} onClick={addDateRow}>
              <Icon name='plus' size={24} color='#B98E5F' />
              <Text>添加日期段</Text>
            </View>
          </View>
          {dateRows.map((row, i) => (
            <View key={i} className={styles.dateRowCard}>
              <View className={styles.optionRow}>
                <Text className={styles.optionIndex}>{i + 1}</Text>
                <View className={styles.optionInputWrap}>
                  <Input
                    className={styles.input}
                    placeholder={rangeLabel(row.dateStart, row.dateEnd) || '标签（可自动生成）'}
                    placeholderClass={styles.placeholder}
                    value={row.label}
                    maxlength={20}
                    onInput={(e) => setDateRowLabel(i, e.detail.value)}
                  />
                </View>
                <View className={styles.optionRemove} onClick={() => removeDateRow(i)}>
                  <Icon name='close' size={24} color='#C25B4E' />
                </View>
              </View>
              <View className={styles.datePickers}>
                <Picker
                  mode='date'
                  value={row.dateStart}
                  onChange={(e) => setDateRange(i, 'dateStart', e.detail.value)}
                >
                  <View className={styles.dateCell}>
                    <Text className={row.dateStart ? styles.dateValue : styles.dateValueEmpty}>
                      {row.dateStart || '开始日期'}
                    </Text>
                  </View>
                </Picker>
                <Text className={styles.dateDash}>–</Text>
                <Picker
                  mode='date'
                  value={row.dateEnd}
                  onChange={(e) => setDateRange(i, 'dateEnd', e.detail.value)}
                >
                  <View className={styles.dateCell}>
                    <Text className={row.dateEnd ? styles.dateValue : styles.dateValueEmpty}>
                      {row.dateEnd || '结束日期'}
                    </Text>
                  </View>
                </Picker>
              </View>
            </View>
          ))}
        </View>
      )}

      <View className={styles.section}>
        <Text className={styles.label}>每人限投</Text>
        <View className={styles.stepper}>
          {[1, 2, 3].map((n) => (
            <View
              key={n}
              className={`${styles.voteNum} ${maxVotes === n ? styles.voteNumActive : ''}`}
              onClick={() => setMaxVotes(n)}
            >
              <Text className={maxVotes === n ? styles.voteNumTextActive : styles.voteNumText}>
                {n} 票
              </Text>
            </View>
          ))}
        </View>
        {kind === 'date' && (
          <Text className={styles.kindHint}>想去 / 超级想去占票额，不想 / 不参与不占</Text>
        )}
      </View>

      <View className={styles.section}>
        <Text className={styles.label}>截止时间</Text>
        <View className={styles.dateRow}>
          <Picker mode='date' value={deadlineDate} onChange={(e) => setDeadlineDate(e.detail.value)}>
            <View className={styles.dateCell}>
              <Text className={styles.dateValue}>{deadlineDate}</Text>
            </View>
          </Picker>
          <Picker mode='time' value={deadlineTime} onChange={(e) => setDeadlineTime(e.detail.value)}>
            <View className={styles.dateCell}>
              <Text className={styles.dateValue}>{deadlineTime}</Text>
            </View>
          </Picker>
        </View>
      </View>

      <View className={styles.footer}>
        <View className={styles.footerBtn} onClick={onSubmit}>
          <Text className={styles.footerBtnText}>
            {submitting ? '发起中…' : '发起投票'}
          </Text>
        </View>
        <Text className={styles.hint}>
          {kind === 'date'
            ? '截止后按意向分确定日期段，发起人可定为出行日期'
            : '截止后自动落锁，平票由发起人决断'}
        </Text>
      </View>
    </View>
  );
};

export default VoteCreatePage;
