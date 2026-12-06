import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon, { type IconName } from '@/components/Icon';
import SectionTitle from '@/components/SectionTitle';
import Tag from '@/components/Tag';
import { callFunction } from '@/services/cloud';
import { aiApi, reportApi } from '@/services/api';
import type { AiUsageSummary } from '@/types';
import type { ReportRecord, ReportTargetType } from '@/types/report';
import styles from './index.module.scss';

const IS_WEAPP = process.env.TARO_ENV === 'weapp';

type AdminTab = 'reports' | 'usage' | 'ops';
type ReportView = 'pending' | 'done';
type OpKey = 'closeExpired' | 'reminderScan' | 'photoReview';

// 分段切换（复用行程详情 tabBar 视觉模式）
const TABS: { key: AdminTab; label: string; icon: IconName }[] = [
  { key: 'reports', label: '举报处理', icon: 'shield' },
  { key: 'usage', label: 'AI 用量', icon: 'chart' },
  { key: 'ops', label: '运维动作', icon: 'toolbox' }
];

const TARGET_TYPE_LABELS: Record<ReportTargetType, string> = {
  user: '用户',
  trip: '出行',
  checkin: '打卡',
  vote: '投票',
  comment: '评论'
};

const OPS: { key: OpKey; icon: IconName; title: string; desc: string }[] = [
  { key: 'closeExpired', icon: 'vote', title: '立即落锁', desc: '检查全部过期投票并写入落锁状态与结果' },
  { key: 'reminderScan', icon: 'bell', title: '立即跑提醒扫描', desc: '手动执行一轮完整提醒扫描（与定时任务同源）' },
  { key: 'photoReview', icon: 'image', title: '补偿复审待审图片', desc: '立即复审未完成审核的打卡照片' }
];

const OP_CONFIRMS: Record<OpKey, { title: string; content: string }> = {
  closeExpired: { title: '立即落锁', content: '将把所有已过截止时间的投票落锁并写入结果，确认执行？' },
  reminderScan: { title: '立即跑提醒扫描', content: '将手动执行一轮完整提醒扫描，确认执行？' },
  photoReview: { title: '补偿复审待审图片', content: '将立即复审待审核的打卡照片，确认执行？' }
};

const fmtTime = (iso?: string) => (iso ? dayjs(iso).format('MM-DD HH:mm') : '—');
const last4 = (s?: string) => String(s || '').slice(-4) || '—';
const fenToYuan = (fen: number) => `${(fen / 100).toFixed(2)}`;

const AdminPage: React.FC = () => {
  // 权限预检（onLoad 最先发起）：null=进行中 / true=管理员 / false=无权限或预检失败
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [gateFailed, setGateFailed] = useState(false);
  const [tab, setTab] = useState<AdminTab>('reports');

  // ---- 举报处理 ----
  const [reportView, setReportView] = useState<ReportView>('pending');
  const [pendingReports, setPendingReports] = useState<ReportRecord[]>([]);
  const [resolvedReports, setResolvedReports] = useState<ReportRecord[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [expandedId, setExpandedId] = useState('');
  const [hideChecked, setHideChecked] = useState(false);
  const [resolvingId, setResolvingId] = useState('');
  // 权限预检已顺带加载了 pending 列表，避免进入页面后重复请求
  const loadedViewRef = useRef<ReportView | null>(null);

  // ---- AI 用量 ----
  const [usageDays, setUsageDays] = useState<1 | 7>(1);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const usageLoadedDaysRef = useRef<number | null>(null);

  // ---- 运维动作 ----
  const [runningOp, setRunningOp] = useState<'' | OpKey>('');

  /** 权限预检 + 举报列表首载；403（非管理员）停在「无权限」，不再发任何管理请求 */
  const runGate = useCallback(async () => {
    setAuthorized(null);
    setGateFailed(false);
    try {
      const res = await reportApi.listReports('pending');
      setPendingReports(res.list || []);
      loadedViewRef.current = 'pending';
      setAuthorized(true);
    } catch (e: any) {
      console.error('[admin] 管理权限预检失败:', e?.message || e);
      // callFunction 对非 0 code 直接抛错：403 的 message 固定为「无权限」
      setGateFailed(!String(e?.message || '').includes('无权限'));
      setAuthorized(false);
    }
  }, []);

  useEffect(() => {
    runGate();
  }, [runGate]);

  const loadReports = useCallback(
    async (view: ReportView) => {
      if (authorized !== true) return;
      setReportsLoading(true);
      try {
        if (view === 'pending') {
          const res = await reportApi.listReports('pending');
          setPendingReports(res.list || []);
        } else {
          // listReports 按单个 status 查询：已处理 = handled + dismissed 合并，按处理时间倒序
          const [handled, dismissed] = await Promise.all([
            reportApi.listReports('handled'),
            reportApi.listReports('dismissed')
          ]);
          const merged = [...(handled.list || []), ...(dismissed.list || [])].sort((a, b) =>
            String(b.handledAt || b.createdAt).localeCompare(String(a.handledAt || a.createdAt))
          );
          setResolvedReports(merged);
        }
      } catch (e: any) {
        console.error('[admin] 举报列表加载失败:', e?.message || e);
        Taro.showToast({ title: '举报列表加载失败', icon: 'none' });
      } finally {
        setReportsLoading(false);
      }
    },
    [authorized]
  );

  // 每个视图首次进入（或切换）时加载；权限预检已覆盖的视图不再重复请求
  useEffect(() => {
    if (authorized !== true) return;
    if (loadedViewRef.current === reportView) return;
    loadedViewRef.current = reportView;
    loadReports(reportView);
  }, [authorized, reportView, loadReports]);

  const loadUsage = useCallback(async (days: 1 | 7) => {
    setUsageLoading(true);
    try {
      const summary = await aiApi.usageSummary({ days });
      setUsage(summary);
    } catch (e: any) {
      console.error('[admin] AI 用量加载失败:', e?.message || e);
      Taro.showToast({ title: '用量加载失败', icon: 'none' });
      setUsage(null);
    } finally {
      setUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authorized !== true || tab !== 'usage') return;
    if (usageLoadedDaysRef.current === usageDays) return;
    usageLoadedDaysRef.current = usageDays;
    loadUsage(usageDays);
  }, [authorized, tab, usageDays, loadUsage]);

  const switchView = (view: ReportView) => {
    if (view === reportView) return;
    setExpandedId('');
    setHideChecked(false);
    setReportView(view);
  };

  const toggleExpand = (id: string) => {
    setHideChecked(false);
    setExpandedId((prev) => (prev === id ? '' : id));
  };

  const handleResolve = async (r: ReportRecord, decision: 'handled' | 'dismissed') => {
    if (!r._id || resolvingId) return;
    setResolvingId(r._id);
    try {
      // 下架内容仅 checkin / comment 类目标在服务端生效
      await reportApi.resolveReport(r._id, decision, decision === 'handled' && hideChecked);
      Taro.showToast({ title: decision === 'handled' ? '已处理' : '已驳回', icon: 'none' });
      setExpandedId('');
      setHideChecked(false);
      loadedViewRef.current = null;
      await loadReports(reportView);
    } catch (e: any) {
      console.error('[admin] 举报处理失败:', e?.message || e);
      Taro.showToast({ title: e?.message || '操作失败，请重试', icon: 'none' });
    } finally {
      setResolvingId('');
    }
  };

  const doRunOp = async (key: OpKey) => {
    setRunningOp(key);
    try {
      if (key === 'closeExpired') {
        // votes.closeExpired：云端与 mock 均返回 { closed }
        const data = await callFunction<{ closed: number }>('votes', { action: 'closeExpired' });
        Taro.showToast({ title: `已落锁 ${(data && data.closed) || 0} 个投票`, icon: 'none' });
        return;
      }
      // reminder_scan 无 H5 mock：H5 端静默降级为提示，不发无效请求
      if (!IS_WEAPP) {
        Taro.showToast({ title: '提醒扫描仅在微信端运行', icon: 'none' });
        return;
      }
      if (key === 'reminderScan') {
        const data = await callFunction<{ created: number }>('reminder_scan', {});
        Taro.showToast({ title: `本轮创建提醒 ${(data && data.created) || 0} 条`, icon: 'none' });
      } else {
        await callFunction<{ created: number }>('reminder_scan', { force: 'photoReview' });
        Taro.showToast({ title: '复审完成', icon: 'none' });
      }
    } catch (e: any) {
      console.error('[admin] 运维动作执行失败:', e?.message || e);
      Taro.showToast({ title: e?.message || '执行失败，请重试', icon: 'none' });
    } finally {
      setRunningOp('');
    }
  };

  const runOp = (key: OpKey) => {
    if (authorized !== true || runningOp) return;
    const confirm = OP_CONFIRMS[key];
    Taro.showModal({
      title: confirm.title,
      content: confirm.content,
      confirmColor: '#2E4B3F',
      success: (res) => {
        if (res.confirm) doRunOp(key);
      }
    });
  };

  // ---- 无权限 / 预检失败门面 ----
  if (authorized === null) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在校验管理权限…</Text>
        </View>
      </View>
    );
  }
  if (authorized === false) {
    return (
      <View className={styles.page}>
        {gateFailed ? (
          <Empty
            icon='cloud'
            title='加载失败'
            desc='权限预检未通过，请稍后重试'
            actionText='重试'
            onAction={runGate}
          />
        ) : (
          <Empty icon='shield' title='无权限' desc='本页面仅管理员可见' />
        )}
      </View>
    );
  }

  const maxActionCount =
    usage && usage.byAction.length > 0
      ? Math.max(...usage.byAction.map((a) => a.count))
      : 0;
  // R5 §5.9：超 AI_DAILY_BUDGET_FEN 当日标红（仅「今日」口径）
  const budgetExceeded = !!(
    usage &&
    usage.days === 1 &&
    usage.budgetFen &&
    usage.costFen > usage.budgetFen
  );

  return (
    <View className={styles.page}>
      {/* 分段切换（行程详情 tabBar 同款视觉） */}
      <View className={styles.tabBar}>
        {TABS.map((t) => (
          <View
            key={t.key}
            className={`${styles.tabItem} ${tab === t.key ? styles.tabItemActive : ''}`}
            onClick={() => setTab(t.key)}
          >
            <Icon
              name={t.icon}
              size={28}
              color={tab === t.key ? '#FFFFFF' : '#8B857A'}
              className={styles.tabIcon}
            />
            <Text className={tab === t.key ? styles.tabTextActive : styles.tabText}>{t.label}</Text>
          </View>
        ))}
      </View>

      <View className={styles.tabContent}>
        {/* ---- Tab 举报处理 ---- */}
        {tab === 'reports' && (
          <View>
            <View className={styles.pillRow}>
              <View
                className={`${styles.pill} ${reportView === 'pending' ? styles.pillActive : ''}`}
                onClick={() => switchView('pending')}
              >
                <Text className={reportView === 'pending' ? styles.pillTextActive : styles.pillText}>
                  待处理
                </Text>
              </View>
              <View
                className={`${styles.pill} ${reportView === 'done' ? styles.pillActive : ''}`}
                onClick={() => switchView('done')}
              >
                <Text className={reportView === 'done' ? styles.pillTextActive : styles.pillText}>
                  已处理
                </Text>
              </View>
            </View>

            {reportsLoading && (
              <View className={styles.loadingRow}>
                <Text className={styles.loadingText}>加载中…</Text>
              </View>
            )}

            {reportView === 'pending' ? (
              pendingReports.length === 0 && !reportsLoading ? (
                <Empty icon='shield' title='没有待处理的举报' desc='新的举报会出现在这里' />
              ) : (
                <View className={styles.list}>
                  {pendingReports.map((r) => {
                    const expanded = expandedId === r._id;
                    const canHide = r.targetType === 'checkin' || r.targetType === 'comment';
                    const busy = resolvingId === r._id;
                    return (
                      <View
                        key={r._id}
                        className={styles.reportCard}
                        onClick={() => toggleExpand(r._id)}
                      >
                        <View className={styles.reportTop}>
                          <Tag
                            label={TARGET_TYPE_LABELS[r.targetType] || r.targetType}
                            readonly
                            size='sm'
                          />
                          <Text className={styles.reportReason}>{r.reason}</Text>
                          <Text className={styles.reportTime}>{fmtTime(r.createdAt)}</Text>
                        </View>
                        <View className={styles.reportMeta}>
                          <Text className={styles.metaLine}>
                            详情：{r.detail ? r.detail : '无补充说明'}
                          </Text>
                          <Text className={styles.metaLine}>
                            举报人：尾号 {last4(r.reporterOpenid || r._openid)}
                          </Text>
                        </View>
                        {expanded && (
                          <View className={styles.expandBox}>
                            <Text className={styles.metaLine}>
                              对象：{TARGET_TYPE_LABELS[r.targetType] || r.targetType} · {r.targetId}
                            </Text>
                            {r.tripId && (
                              <Text className={styles.metaLine}>所属行程：{r.tripId}</Text>
                            )}
                            {canHide && (
                              <View
                                className={styles.hideCheck}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setHideChecked((v) => !v);
                                }}
                              >
                                <View
                                  className={`${styles.checkBox} ${
                                    hideChecked ? styles.checkBoxOn : ''
                                  }`}
                                >
                                  {hideChecked && <Icon name='check' size={22} color='#FFFFFF' />}
                                </View>
                                <Text className={styles.hideCheckText}>处理时下架该内容</Text>
                              </View>
                            )}
                            <View className={styles.actionRow} onClick={(e) => e.stopPropagation()}>
                              <View className={styles.actionBtnWrap}>
                                <Button
                                  type='secondary'
                                  size='sm'
                                  block
                                  disabled={busy}
                                  onClick={() => handleResolve(r, 'dismissed')}
                                >
                                  驳回
                                </Button>
                              </View>
                              <View className={styles.actionBtnWrap}>
                                <Button
                                  type='primary'
                                  size='sm'
                                  block
                                  loading={busy}
                                  onClick={() => handleResolve(r, 'handled')}
                                >
                                  处理
                                </Button>
                              </View>
                            </View>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              )
            ) : resolvedReports.length === 0 && !reportsLoading ? (
              <Empty icon='history' title='还没有处理记录' desc='驳回或处理过的举报会留在这里' />
            ) : (
              <View className={styles.list}>
                {resolvedReports.map((r) => (
                  <View key={r._id} className={styles.reportCard}>
                    <View className={styles.reportTop}>
                      <Tag
                        label={TARGET_TYPE_LABELS[r.targetType] || r.targetType}
                        readonly
                        size='sm'
                      />
                      <Text className={styles.reportReason}>{r.reason}</Text>
                      <Text
                        className={
                          r.status === 'handled' ? styles.badgeHandled : styles.badgeDismissed
                        }
                      >
                        {r.status === 'handled' ? '已处理' : '已驳回'}
                      </Text>
                    </View>
                    <View className={styles.reportMeta}>
                      <Text className={styles.metaLine}>举报时间：{fmtTime(r.createdAt)}</Text>
                      <Text className={styles.metaLine}>
                        处理于 {fmtTime(r.handledAt)} · 管理员尾号 {last4(r.handledBy)}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* ---- Tab AI 用量 ---- */}
        {tab === 'usage' && (
          <View>
            <View className={styles.pillRow}>
              <View
                className={`${styles.pill} ${usageDays === 1 ? styles.pillActive : ''}`}
                onClick={() => setUsageDays(1)}
              >
                <Text className={usageDays === 1 ? styles.pillTextActive : styles.pillText}>
                  今日
                </Text>
              </View>
              <View
                className={`${styles.pill} ${usageDays === 7 ? styles.pillActive : ''}`}
                onClick={() => setUsageDays(7)}
              >
                <Text className={usageDays === 7 ? styles.pillTextActive : styles.pillText}>
                  近 7 日
                </Text>
              </View>
            </View>

            {usageLoading && !usage && (
              <View className={styles.loadingRow}>
                <Text className={styles.loadingText}>加载中…</Text>
              </View>
            )}

            {usage && usage.calls === 0 && !usageLoading ? (
              <Empty icon='chart' title='统计范围内暂无 AI 调用' />
            ) : usage ? (
              <View className={styles.list}>
                <View className={styles.statCard}>
                  <View className={styles.statCell}>
                    <Text className={styles.statNum}>{usage.calls}</Text>
                    <Text className={styles.statLabel}>调用次数</Text>
                  </View>
                  <View className={styles.statCell}>
                    <Text className={styles.statNum}>{usage.okCount}</Text>
                    <Text className={styles.statLabel}>成功</Text>
                  </View>
                  <View className={styles.statCell}>
                    <Text className={styles.statNum}>{usage.failCount}</Text>
                    <Text className={styles.statLabel}>失败</Text>
                  </View>
                  <View className={styles.statCell}>
                    <Text
                      className={budgetExceeded ? styles.statNumWarn : styles.statNum}
                    >
                      {fenToYuan(usage.costFen)}
                    </Text>
                    <Text className={styles.statLabel}>估算费用（元）</Text>
                  </View>
                </View>
                {budgetExceeded && (
                  <Text className={styles.budgetNote}>当日估算费用已超日预算，请留意用量</Text>
                )}

                <View className={styles.blockCard}>
                  <SectionTitle title='按动作分布' />
                  {usage.byAction.length === 0 ? (
                    <Text className={styles.emptyLine}>暂无动作明细</Text>
                  ) : (
                    <View className={styles.barList}>
                      {usage.byAction.map((a) => (
                        <View key={a.action} className={styles.barRow}>
                          <View className={styles.barTop}>
                            <Text className={styles.barLabel}>{a.action}</Text>
                            <Text className={styles.barValue}>{a.count} 次</Text>
                          </View>
                          <View className={styles.barTrack}>
                            <View
                              className={styles.barFill}
                              style={{
                                width: `${
                                  maxActionCount > 0
                                    ? Math.round((a.count / maxActionCount) * 100)
                                    : 0
                                }%`
                              }}
                            />
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>

                <View className={styles.blockCard}>
                  <SectionTitle title='用量前十用户' />
                  {usage.topUsers.length === 0 ? (
                    <Text className={styles.emptyLine}>暂无用户用量</Text>
                  ) : (
                    <View className={styles.userList}>
                      {usage.topUsers.map((u, i) => (
                        <View key={`${u.openidMasked}-${i}`} className={styles.userRow}>
                          <Text className={styles.userMask}>尾号 {u.openidMasked}</Text>
                          <Text className={styles.userStat}>
                            {u.count} 次 · {fenToYuan(u.costFen)} 元
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </View>
            ) : null}
          </View>
        )}

        {/* ---- Tab 运维动作 ---- */}
        {tab === 'ops' && (
          <View className={styles.list}>
            {OPS.map((op) => (
              <View key={op.key} className={styles.opCard}>
                <View className={styles.opTop}>
                  <View className={styles.opBadge}>
                    <Icon name={op.icon} size={36} color='#B98E5F' />
                  </View>
                  <View className={styles.opInfo}>
                    <Text className={styles.opTitle}>{op.title}</Text>
                    <Text className={styles.opDesc}>{op.desc}</Text>
                  </View>
                </View>
                <Button
                  type='primary'
                  size='md'
                  block
                  loading={runningOp === op.key}
                  disabled={!!runningOp && runningOp !== op.key}
                  onClick={() => runOp(op.key)}
                >
                  {runningOp === op.key ? '执行中…' : '确认执行'}
                </Button>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
};

export default AdminPage;
