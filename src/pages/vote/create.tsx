import React, { useRef, useState } from 'react';
import { View, Text, Input, Picker } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Icon from '@/components/Icon';
import dayjs from 'dayjs';
import { voteApi } from '@/services/api';
import { HOLIDAY_PRESETS } from '@/utils/constants';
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
type DatePresetKey = 'weekends' | 'holiday' | 'breaks';
type OptionTemplateKey = 'city' | 'stay' | 'icebreak' | 'budget';

const DATE_PRESET_PILLS: { key: DatePresetKey; label: string }[] = [
  { key: 'weekends', label: '未来 3 个周末' },
  { key: 'holiday', label: '下个法定假期' },
  { key: 'breaks', label: '寒暑假窗口' }
];

const OPTION_TEMPLATES: {
  key: OptionTemplateKey;
  label: string;
  title: string;
  options: string[];
}[] = [
  {
    key: 'city',
    label: '去哪座城',
    title: '这趟去哪座城？',
    options: ['南京 · 逛吃书店', '成都 · 熊猫茶馆', '青岛 · 海风日落', '长沙 · 夜市特种兵']
  },
  {
    key: 'stay',
    label: '住青旅还是民宿',
    title: '住宿类型怎么选',
    options: ['青旅多人间（人均省钱）', '整租民宿（适合桌游聚会）', '地铁口快捷酒店']
  },
  {
    key: 'icebreak',
    label: '社团破冰项目',
    title: '团建破冰玩什么',
    options: ['草坪飞盘/户外拓展', '桌游狼人杀/剧本杀', '周边农家乐聚餐']
  },
  {
    key: 'budget',
    label: '人均预算上限',
    title: '本次人均预算上限',
    options: ['300 以内（特种兵）', '300-600（学生穷游）', '600-1000（舒适一点）']
  }
];

const emptyDateRow = (): DateRowDraft => ({ label: '', dateStart: '', dateEnd: '' });

/** 格式化周六日区间（如 12月19日–12月20日（周六日）） */
const formatWeekendRow = (sat: dayjs.Dayjs): DateRowDraft => {
  const sun = sat.add(1, 'day');
  return {
    label: `${sat.format('M月D日')}–${sun.format('M月D日')}（周六日）`.slice(0, 20),
    dateStart: sat.format('YYYY-MM-DD'),
    dateEnd: sun.format('YYYY-MM-DD')
  };
};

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
  const [activeDatePreset, setActiveDatePreset] = useState<DatePresetKey | null>(null);
  const [activeOptionTpl, setActiveOptionTpl] = useState<OptionTemplateKey | null>(null);
  /** 自动预填的标题，切换快捷模板时可安全覆盖，保留用户手动修改 */
  const autoTitleRef = useRef('');

  const applyTitleIfAuto = (nextTitle: string) => {
    if (!title.trim() || title === autoTitleRef.current) {
      setTitle(nextTitle);
      autoTitleRef.current = nextTitle;
    }
  };

  const applyDatePreset = (key: DatePresetKey) => {
    const today = dayjs().startOf('day');
    if (key === 'weekends') {
      // 今日为周六(6)时从本周末起算(0)，否则推算到下个周六
      const daysToSat = (6 - today.day() + 7) % 7;
      const firstSat = today.add(daysToSat, 'day');
      setDateRows([0, 1, 2].map((w) => formatWeekendRow(firstSat.add(w * 7, 'day'))));
      applyTitleIfAuto('凑个都有空的周末');
      setActiveDatePreset(key);
      return;
    }
    if (key === 'holiday') {
      const upcoming = HOLIDAY_PRESETS.filter(
        (p) => !dayjs(p.startDate).isBefore(today, 'day')
      ).slice(0, 3);
      if (upcoming.length === 0) {
        Taro.showToast({ title: '暂无近期法定假期，请手动选择日期', icon: 'none' });
        return;
      }
      const rows: DateRowDraft[] = upcoming.map((p) => ({
        label: `${p.label}（${rangeLabel(p.startDate, p.endDate)}）`.slice(0, 20),
        dateStart: p.startDate,
        dateEnd: p.endDate
      }));
      if (rows.length < 2) {
        rows.push(emptyDateRow());
        Taro.showToast({ title: '近期仅剩 1 档法定假期，请再补 1 个日期段', icon: 'none' });
      }
      setDateRows(rows);
      applyTitleIfAuto('假期去哪玩 · 凑时间');
      setActiveDatePreset(key);
      return;
    }
    // 寒暑假窗口：从 HOLIDAY_PRESETS 匹配寒假/暑假，不足 2 条时附带前后相邻周末
    const breaks = HOLIDAY_PRESETS.filter(
      (p) =>
        (p.label === '寒假' || p.label === '暑假') &&
        !dayjs(p.endDate).isBefore(today, 'day')
    );
    const rows: DateRowDraft[] = breaks.map((p) => ({
      label: `${p.label}（${rangeLabel(p.startDate, p.endDate)}）`.slice(0, 20),
      dateStart: p.startDate,
      dateEnd: p.endDate
    }));
    if (rows.length < 2) {
      const anchor = breaks[0] ? dayjs(breaks[0].startDate) : today;
      const prevSatOffset = (anchor.day() + 1) % 7 || 7;
      const prevSat = anchor.subtract(prevSatOffset, 'day');
      const endAnchor = breaks[0] ? dayjs(breaks[0].endDate) : today;
      const nextSatOffset = (6 - endAnchor.day() + 7) % 7 || 7;
      const nextSat = endAnchor.add(nextSatOffset, 'day');
      const candidates = [prevSat, nextSat, nextSat.add(7, 'day')];
      for (const sat of candidates) {
        if (rows.length >= 2) break;
        if (sat.isBefore(today, 'day')) continue;
        const row = formatWeekendRow(sat);
        if (!rows.some((r) => r.dateStart === row.dateStart)) {
          rows.push(row);
        }
      }
    }
    setDateRows(rows);
    setActiveDatePreset(key);
  };

  const applyOptionTemplate = (key: OptionTemplateKey) => {
    const tpl = OPTION_TEMPLATES.find((t) => t.key === key);
    if (!tpl) return;
    setOptions([...tpl.options]);
    applyTitleIfAuto(tpl.title);
    setActiveOptionTpl(key);
  };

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
            if (i === 0 && prefillOpt && label.trim() === prefillOpt.label.trim()) {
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
          <View className={styles.quickBar}>
            <Text className={styles.quickTitle}>校园投票模板</Text>
            <View className={styles.quickPills}>
              {OPTION_TEMPLATES.map((tpl) => {
                const isActive = activeOptionTpl === tpl.key;
                return (
                  <View
                    key={tpl.key}
                    className={`${styles.quickPill} ${isActive ? styles.quickPillActive : ''}`}
                    onClick={() => applyOptionTemplate(tpl.key)}
                  >
                    <Text className={isActive ? styles.quickPillTextActive : styles.quickPillText}>
                      {tpl.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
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
          <View className={styles.quickBar}>
            <Text className={styles.quickTitle}>一键填入校园档期</Text>
            <View className={styles.quickPills}>
              {DATE_PRESET_PILLS.map((pill) => {
                const isActive = activeDatePreset === pill.key;
                return (
                  <View
                    key={pill.key}
                    className={`${styles.quickPill} ${isActive ? styles.quickPillActive : ''}`}
                    onClick={() => applyDatePreset(pill.key)}
                  >
                    <Text className={isActive ? styles.quickPillTextActive : styles.quickPillText}>
                      {pill.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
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
        <Text className={styles.kindHint}>想去 / 超级想去占票额，不想 / 不参与不占</Text>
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
