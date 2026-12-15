import React from 'react';
import { View, Text } from '@tarojs/components';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import {
  directiveForIssue,
  CHECK_DIMENSION_LABEL,
  CHECK_DIMENSION_ORDER
} from '@/utils/tripCheck';
import type { TripCheckIssue, TripCheckReport, TripCheckSeverity } from '@/types';
import styles from './index.module.scss';

interface Props {
  /** 受控显隐 */
  visible: boolean;
  /** 体检报告（端侧 runTripCheck 产出） */
  report: TripCheckReport;
  /** 一键修复：入参为 aiGuideRefine 风格指令 + 定位问题（草稿态按指令 LLM 调整，
   *  已写入态按问题端侧修复后写回）；未提供时隐藏全部修复按钮 */
  onFix?: (directive: string, issue: TripCheckIssue) => void;
  onClose: () => void;
}

/** 严重度 → 展示名 */
const SEVERITY_LABEL: Record<TripCheckSeverity, string> = {
  warn: '注意',
  fail: '需调整',
  remind: '提醒'
};

/** 分数带：评语 + 条形/徽章用色（字面量与令牌同值：$color-success / $color-warning / $color-error，TS 侧无法引用 SCSS 变量） */
function scoreBand(score: number): { label: string; color: string } {
  if (score >= 80) return { label: '良好，可以放心出发', color: '#4A7B5C' };
  if (score >= 60) return { label: '需注意，有几处建议调整', color: '#C99143' };
  return { label: '建议调整后再出发', color: '#C25B4E' };
}

const CAMPUS_CUES: { keyword: string; label: string }[] = [
  { keyword: '学生证', label: '学生证优惠' },
  { keyword: '门禁', label: '宿舍门禁' },
  { keyword: '青旅', label: '青旅/平价住宿' },
  { keyword: '社团', label: '社团节奏' }
];

const formatTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
};

/** 出发前体检报告半屏抽屉：总分 + 六维度纯 CSS 条形 + 问题列表 + 一键修复（R5 §6.4） */
const CheckReport: React.FC<Props> = ({ visible, report, onFix, onClose }) => {
  if (!visible) return null;

  const band = scoreBand(report.score);
  // 一键修复条目：指令与定位问题成对回调（去重口径与 buildRefineDirectives 一致，按指令文本去重）
  const fixItems: { directive: string; issue: TripCheckIssue }[] = [];
  for (const issue of report.issues) {
    const d = directiveForIssue(issue);
    if (d && !fixItems.some((f) => f.directive === d)) fixItems.push({ directive: d, issue });
  }

  // 主动追问（借鉴 Trip.com）：取首个强度/通勤/门禁问题所在天，生成 1-2 条追问 + 修复按钮
  const firstStrengthDay = report.issues.find(
    (it) => it.dimension === 'strength' && it.dayIndex
  );
  const firstCommuteDay = report.issues.find(
    (it) => it.dimension === 'commute' && it.dayIndex
  );
  const firstCurfewDay = report.issues.find(
    (it) => it.dimension === 'time' && it.dayIndex && it.message.includes('门禁')
  );
  const followUps: { text: string; directive: string; issue: TripCheckIssue }[] = [];
  if (firstStrengthDay && firstStrengthDay.dayIndex) {
    const d = directiveForIssue(firstStrengthDay);
    if (d) {
      followUps.push({
        text: `要不要让第 ${firstStrengthDay.dayIndex} 天轻松一点？`,
        directive: d,
        issue: firstStrengthDay
      });
    }
  }
  if (followUps.length < 2 && firstCommuteDay && firstCommuteDay.dayIndex) {
    const d = directiveForIssue(firstCommuteDay);
    if (d) {
      followUps.push({
        text: `要不要把第 ${firstCommuteDay.dayIndex} 天的点重新顺一遍？`,
        directive: d,
        issue: firstCommuteDay
      });
    }
  }
  if (followUps.length < 2 && firstCurfewDay && firstCurfewDay.dayIndex) {
    const d = directiveForIssue(firstCurfewDay);
    if (d) {
      followUps.push({
        text: `要不要精简第 ${firstCurfewDay.dayIndex} 天晚间行程避开门禁？`,
        directive: d,
        issue: firstCurfewDay
      });
    }
  }

  const campusTags = CAMPUS_CUES.filter(({ keyword }) =>
    report.issues.some((it) => it.message.includes(keyword))
  ).map((item) => item.label);

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <View className={styles.titleRow}>
            <Icon name='clipboard' size={32} color='#2E4B3F' />
            <Text className={styles.title}>出发前行程检查</Text>
          </View>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        <View className={styles.body}>
          {/* 总分 + 一句话评语 */}
          <View className={styles.scoreCard}>
            <View className={styles.scoreBadge}>
              <Text className={styles.scoreNum}>{report.score}</Text>
              <Text className={styles.scoreUnit}>分</Text>
            </View>
            <View className={styles.scoreInfo}>
              <Text className={styles.scoreComment} style={{ color: band.color }}>
                {band.label}
              </Text>
              <Text className={styles.scoreMeta}>
                {report.issues.length > 0
                  ? `${report.issues.length} 条建议 · ${formatTime(report.checkedAt)}`
                  : `未发现问题 · ${formatTime(report.checkedAt)}`}
              </Text>
            </View>
          </View>

          {/* 校园出行校准提示（命中学生证/门禁/青旅/社团规则时极简展示） */}
          {campusTags.length > 0 && (
            <View className={styles.campusBanner}>
              <Icon name='target' size={26} color='#2E4B3F' />
              <Text className={styles.campusBannerText}>
                已按校园口径校准：{campusTags.join(' · ')}
              </Text>
            </View>
          )}

          {/* 六维度条形（纯 CSS，禁图表库） */}
          <View className={styles.barsCard}>
            {CHECK_DIMENSION_ORDER.map((dim) => {
              const val = report.dimensionScores[dim] ?? 100;
              const b = scoreBand(val);
              return (
                <View key={dim} className={styles.barRow}>
                  <Text className={styles.barLabel}>{CHECK_DIMENSION_LABEL[dim]}</Text>
                  <View className={styles.barTrack}>
                    <View
                      className={styles.barFill}
                      style={{ width: `${Math.max(4, val)}%`, backgroundColor: b.color }}
                    />
                  </View>
                  <Text className={styles.barScore}>{val}</Text>
                </View>
              );
            })}
          </View>

          {/* 问题列表（每条定位到天；纯展示，不做点按跳转） */}
          {report.issues.length > 0 ? (
            <View className={styles.issueList}>
              {report.issues.map((it, idx) => (
                <View key={idx} className={styles.issueRow}>
                  <View className={styles.issueHead}>
                    <Text
                      className={`${styles.sev} ${
                        it.severity === 'fail'
                          ? styles.sevFail
                          : it.severity === 'warn'
                            ? styles.sevWarn
                            : styles.sevRemind
                      }`}
                    >
                      {SEVERITY_LABEL[it.severity]}
                    </Text>
                    <Text className={styles.issueDim}>{CHECK_DIMENSION_LABEL[it.dimension]}</Text>
                    {typeof it.dayIndex === 'number' && (
                      <Text className={styles.dayChip}>第 {it.dayIndex} 天</Text>
                    )}
                  </View>
                  <Text className={styles.issueMsg}>{it.message}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View className={styles.allGood}>
              <Icon name='check' size={36} color='#4A7B5C' />
              <Text className={styles.allGoodText}>强度、通勤、时间、预算、预约都没查出问题</Text>
            </View>
          )}

          {/* 一键修复：问题映射为修复指令（草稿态走 aiGuideRefine，已写入态端侧修复后写回） */}
          {onFix && fixItems.length > 0 && (
            <View className={styles.fixWrap}>
              <Text className={styles.sectionLabel}>一键修复</Text>
              {fixItems.map((f) => (
                <View key={f.directive} className={styles.fixRow}>
                  <Text className={styles.fixText}>{f.directive}</Text>
                  <Button type='accent' size='sm' onClick={() => onFix(f.directive, f.issue)}>
                    一键修复
                  </Button>
                </View>
              ))}
            </View>
          )}

          {/* 主动追问：1-2 条建议按钮 */}
          {onFix && followUps.length > 0 && (
            <View className={styles.fixWrap}>
              <Text className={styles.sectionLabel}>还可以这样调</Text>
              {followUps.map((f) => (
                <View key={f.text} className={styles.fixRow}>
                  <Text className={styles.fixText}>{f.text}</Text>
                  <Button
                    type='secondary'
                    size='sm'
                    onClick={() => onFix(f.directive, f.issue)}
                  >
                    试试
                  </Button>
                </View>
              ))}
            </View>
          )}
        </View>

        <View className={styles.actions}>
          <Button type='secondary' size='md' block onClick={onClose}>
            关闭
          </Button>
        </View>
      </View>
    </View>
  );
};

export default CheckReport;
