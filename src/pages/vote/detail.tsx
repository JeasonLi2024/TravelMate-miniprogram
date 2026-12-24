import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Button as TaroButton } from '@tarojs/components';
import Taro, { useRouter, useShareAppMessage } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import MemberName from '@/components/MemberName';
import IntentVote from '@/components/IntentVote';
import { voteApi, tripApi } from '@/services/api';
import { requestSubscribes } from '@/utils/subscribe';
import { useUserStore } from '@/stores/user';
import { VOTE_POLL_INTERVAL } from '@/utils/constants';
import { countdownText } from '@/utils/format';
import type { Vote, VoteIntent, VoteOption, UserIdentity } from '@/types';
import styles from './detail.module.scss';

/** 想去 / 超级想去占票额，参与 voteCount；不想 / 不参与不占 */
const isPositive = (intent: VoteIntent | 0 | undefined): boolean =>
  intent === 1 || intent === 2;

/** 服务端返回 → 本地编辑态（存量明细无 intent 字段，视为「想去」） */
const initIntents = (v: Vote): Record<string, VoteIntent | 0> => {
  const m: Record<string, VoteIntent | 0> = {};
  if (v.myIntents && Object.keys(v.myIntents).length > 0) {
    for (const key of Object.keys(v.myIntents)) m[key] = v.myIntents[key];
  } else if (v.myOptionIds) {
    v.myOptionIds.forEach((id) => {
      m[id] = 1;
    });
  }
  return m;
};

/** 可用性网格格子的短文案与配色 class（不用 emoji，纯文本容器） */
const intentGlyph = (intent: VoteIntent | undefined) => {
  if (intent === 2) return { text: '超想', cls: styles.cellHot };
  if (intent === 1) return { text: '想', cls: styles.cellWant };
  if (intent === -1) return { text: '不想', cls: styles.cellMeh };
  if (intent === -2) return { text: '不参', cls: styles.cellOut };
  return { text: '—', cls: styles.cellNone };
};

const VoteDetailPage: React.FC = () => {
  const router = useRouter();
  const voteId = router.params.voteId || '';
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);
  const meOpenid = user?._openid;

  const [vote, setVote] = useState<Vote | null>(null);
  const [tripMemberIdentities, setTripMemberIdentities] = useState<Record<string, UserIdentity>>({});
  const [myIntents, setMyIntents] = useState<Record<string, VoteIntent | 0>>({});
  const [submitting, setSubmitting] = useState(false);
  const [settingDates, setSettingDates] = useState(false);
  const [written, setWritten] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = async (silent = false) => {
    try {
      const v = await voteApi.getVote(voteId);
      setVote(v);
      // 静默轮询不覆盖本地未提交的意向编辑
      if (!silent) setMyIntents(initIntents(v));
    } catch (e: any) {
      console.error('[vote/detail] getVote failed', e);
      if (!silent) Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
    }
  };

  useEffect(() => {
    load();
    // open 状态轮询（10s）
    timerRef.current = setInterval(() => load(true), VOTE_POLL_INTERVAL);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voteId]);

  useEffect(() => {
    if (!tripId) {
      setTripMemberIdentities({});
      return;
    }
    let cancelled = false;
    tripApi
      .getTrip(tripId)
      .then((t) => {
        if (cancelled) return;
        const next: Record<string, UserIdentity> = {};
        for (const m of t?.members || []) {
          if (m.openid && m.identity) next[m.openid] = m.identity;
        }
        setTripMemberIdentities(next);
      })
      .catch(() => {
        // 静默忽略：不因成员身份拉取失败阻塞投票页
      });
    return () => {
      cancelled = true;
    };
  }, [tripId]);

  const memberIdentityMap = useMemo(() => {
    const map: Record<string, UserIdentity> = { ...tripMemberIdentities };
    if (meOpenid && user?.identity && !map[meOpenid]) {
      map[meOpenid] = user.identity;
    }
    return map;
  }, [tripMemberIdentities, meOpenid, user?.identity]);

  useShareAppMessage(() => ({
    title: `帮「${vote?.title || '投票'}」投一票`,
    path: `/pages/vote/detail?voteId=${voteId}&tripId=${tripId}`
  }));

  const isDateVote = vote?.kind === 'date';
  const isCreator = !!(vote && meOpenid && vote.createdBy === meOpenid);
  const isOpen = vote?.status === 'open';

  const changed = useMemo(() => {
    if (!vote) return false;
    const baseline = initIntents(vote);
    const keys = new Set([...Object.keys(baseline), ...Object.keys(myIntents)]);
    for (const k of keys) {
      if ((baseline[k] || 0) !== (myIntents[k] || 0)) return true;
    }
    return false;
  }, [vote, myIntents]);

  /** 已占票额的意向数（想去 / 超级想去） */
  const positiveCount = useMemo(
    () => Object.values(myIntents).filter(isPositive).length,
    [myIntents]
  );

  /** 日期投票的最佳日期段（intentScore 最高且有成员表态） */
  const bestOption = useMemo<VoteOption | null>(() => {
    if (!vote || vote.kind !== 'date') return null;
    let best: VoteOption | null = null;
    for (const o of vote.options) {
      const score = o.intentScore ?? 0;
      if (!best || score > (best.intentScore ?? 0)) best = o;
    }
    if (best && (best.intentScore ?? 0) > 0) return best;
    return null;
  }, [vote]);

  const handleIntentChange = (optionId: string, intent: VoteIntent | 0) => {
    if (!isOpen || submitting || !vote) return;
    // 限票额仅在想去/超级想去方向生效（不想/不参与不占票额）
    if (isPositive(intent) && !isPositive(myIntents[optionId])) {
      if (positiveCount >= vote.maxVotesPerUser) {
        Taro.showToast({ title: `每人限投 ${vote.maxVotesPerUser} 票`, icon: 'none' });
        return;
      }
    }
    setMyIntents((prev) => ({ ...prev, [optionId]: intent }));
  };

  const submit = async () => {
    if (!changed) return;
    // 订阅授权须在点击手势上下文内最先调用（模板未配置时静默跳过）
    await requestSubscribes(['voteClosed']);
    // selections 为完整意向集：未列出的选项视为撤回该选项的记录
    const selections = Object.entries(myIntents)
      .filter(([, intent]) => intent !== 0)
      .map(([optionId, intent]) => ({ optionId, intent: intent as VoteIntent }));
    setSubmitting(true);
    try {
      const updated = await voteApi.castVote(voteId, selections);
      setVote(updated);
      setMyIntents(initIntents(updated));
      Taro.showToast({ title: '已记录你的意向', icon: 'success' });
    } catch (e: any) {
      console.error('[vote/detail] castVote failed', e);
      Taro.showToast({ title: e?.message || '投票失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  /** 日期投票：发起人把得定日期写为出行日期 */
  const applyDates = async () => {
    if (!vote?.resultDateStart) return;
    if (!tripId) {
      Taro.showToast({ title: '缺少行程信息', icon: 'none' });
      return;
    }
    setSettingDates(true);
    try {
      await tripApi.setDates({
        tripId,
        dateStart: vote.resultDateStart,
        dateEnd: vote.resultDateEnd || vote.resultDateStart
      });
      Taro.showToast({ title: '已设为出行日期', icon: 'success' });
      setTimeout(() => {
        // 页面栈只有 1 层时 navigateBack 会报错，改为回首页
        if (Taro.getCurrentPages().length > 1) Taro.navigateBack();
        else Taro.reLaunch({ url: '/pages/index/index' });
      }, 600);
    } catch (e: any) {
      console.error('[vote/detail] setDates failed', e);
      Taro.showToast({ title: e?.message || '设置失败', icon: 'none' });
    } finally {
      setSettingDates(false);
    }
  };

  const writeToItinerary = async () => {
    if (!vote?.resultOptionId) return;
    if (!tripId) {
      Taro.showToast({ title: '缺少行程信息', icon: 'none' });
      return;
    }
    try {
      const res = await tripApi.writeVoteResult({ tripId, voteId });
      Taro.showToast({
        title: res.written > 0 ? '已写入行程' : '已在行程中',
        icon: 'success'
      });
      setWritten(true);
    } catch (e: any) {
      console.error('[vote/detail] writeVoteResult failed', e);
      Taro.showToast({ title: e?.message || '写入失败', icon: 'none' });
    }
  };

  const resolveTie = (optionId: string) => {
    Taro.showModal({
      title: '平票决断',
      content: '确定将此选项作为最终结果写入投票？',
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const updated = await voteApi.resolveTie(voteId, optionId);
          setVote(updated);
          Taro.showToast({ title: '已决断', icon: 'success' });
        } catch (e: any) {
          console.error('[vote/detail] resolveTie failed', e);
          Taro.showToast({ title: e?.message || '决断失败', icon: 'none' });
        }
      }
    });
  };

  /** H5 端复制纯文本群投票邀请（严禁 emoji） */
  const copyVoteInvite = () => {
    if (!vote) return;
    const deadlineLabel = dayjs(vote.deadline).isValid()
      ? dayjs(vote.deadline).format('YYYY-MM-DD HH:mm')
      : vote.deadline;
    const previewLines = vote.options
      .slice(0, 4)
      .map((o, idx) => {
        const rangeSuffix =
          vote.kind === 'date' && o.dateStart && o.dateEnd
            ? `（${o.dateStart} ~ ${o.dateEnd}）`
            : '';
        return `${idx + 1}. ${o.label}${rangeSuffix}`;
      })
      .join('\n');
    const moreText = vote.options.length > 4 ? `\n等共 ${vote.options.length} 个候选` : '';
    const pageUrl =
      typeof window !== 'undefined'
        ? window.location.href
        : `/pages/vote/detail?voteId=${voteId}&tripId=${tripId}`;
    const inviteText = [
      `【轻行搭子 · 投票邀请】${vote.title}`,
      `截止时间：${deadlineLabel}`,
      '候选项：',
      `${previewLines}${moreText}`,
      `投票链接：${pageUrl}`
    ].join('\n');
    Taro.setClipboardData({ data: inviteText })
      .then(() => {
        Taro.showToast({ title: '已复制邀请，可发到宿舍/社团群', icon: 'none' });
      })
      .catch((e) => {
        console.error('[vote/detail] setClipboardData failed', e);
        Taro.showToast({ title: '复制失败，请手动复制链接', icon: 'none' });
      });
  };

  if (!vote) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在打开投票…</Text>
        </View>
      </View>
    );
  }

  const members = vote.memberIntents || [];
  const isTie = vote.status === 'closed' && !vote.resultOptionId;
  const total = vote.options.reduce((s, o) => s + o.voteCount, 0);

  /** 日期模式：可用性网格（行=候选日期段，列=成员，格=意向） */
  const renderDateGrid = () => (
    <View className={styles.gridCard}>
      <View className={`${styles.gridRow} ${styles.gridHead}`}>
        <Text className={styles.gridOptionHead}>候选日期段</Text>
        {members.map((m) => (
          <View key={m.openid} className={styles.gridMember}>
            <MemberName
              nickname={m.nickname.slice(0, 4)}
              identity={memberIdentityMap[m.openid]}
              iconSize={20}
              textClassName={styles.gridMemberText}
            />
          </View>
        ))}
      </View>
      {vote.options.map((o) => (
        <View
          key={o.id}
          className={`${styles.gridRow} ${bestOption?.id === o.id ? styles.gridBestRow : ''}`}
        >
          <View className={styles.gridOption}>
            <Text className={styles.gridLabel}>{o.label}</Text>
            <Text className={styles.gridDate}>
              {o.dateStart} ~ {o.dateEnd}
            </Text>
          </View>
          {members.map((m) => {
            const g = intentGlyph(m.intents[o.id]);
            return (
              <Text key={m.openid} className={`${styles.gridCell} ${g.cls}`}>
                {g.text}
              </Text>
            );
          })}
        </View>
      ))}
    </View>
  );

  /** 每个选项的四向意向操作区（截止后只读） */
  const renderIntentRow = (o: VoteOption) => (
    <View className={styles.intentRow}>
      <IntentVote
        value={myIntents[o.id] || 0}
        disabled={!isOpen || submitting}
        onChange={(intent) => handleIntentChange(o.id, intent)}
      />
    </View>
  );

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>{vote.title}</Text>
        <Text className={styles.sub}>
          {isOpen
            ? `${countdownText(vote.deadline)} 截止 · 每人限投 ${vote.maxVotesPerUser} 票（想去 / 超级想去占票额）`
            : isTie
              ? '平票 · 等待发起人决断'
              : '投票已落锁'}
        </Text>
      </View>

      {vote.tieBreakNote && <Text className={styles.tieNote}>{vote.tieBreakNote}</Text>}

      {isDateVote && renderDateGrid()}

      {isDateVote && bestOption && (
        <View className={styles.bestCard}>
          <Text className={styles.bestLabel}>最佳日期</Text>
          <Text className={styles.bestValue}>{bestOption.label}</Text>
          <Text className={styles.bestMeta}>
            {bestOption.dateStart} ~ {bestOption.dateEnd} · 意向 {bestOption.intentScore ?? 0}
          </Text>
        </View>
      )}

      <View className={styles.optionList}>
        {vote.options.map((o) => {
          const pct = total ? Math.round((o.voteCount / total) * 100) : 0;
          const myIntent = myIntents[o.id] || 0;
          const isMine = isPositive(myIntent);
          const isWinner = vote.resultOptionId === o.id;
          return (
            <View
              key={o.id}
              className={`${styles.optionCard} ${isMine ? styles.optionMine : ''} ${isWinner ? styles.optionWinner : ''}`}
            >
              <View className={styles.optionBgBar} style={{ width: `${pct}%` }} />
              <View className={styles.optionContent}>
                <View className={styles.optionTextCol}>
                  <Text className={styles.optionLabel}>{o.label}</Text>
                  {isDateVote && (
                    <Text className={styles.dateRange}>
                      {o.dateStart} ~ {o.dateEnd}
                    </Text>
                  )}
                </View>
                <View className={styles.optionRight}>
                  {isMine && <Text className={styles.myMark}>我投的</Text>}
                  <View className={isWinner ? styles.winnerMark : styles.winnerMarkOff}>
                    <Icon name='check' size={24} color='#FFFFFF' />
                  </View>
                  {isTie && isCreator && (
                    <View
                      className={styles.decideBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        resolveTie(o.id);
                      }}
                    >
                      <Text className={styles.decideText}>决断</Text>
                    </View>
                  )}
                  <Text className={styles.optionCount}>
                    {o.voteCount} 票 · 意向 {o.intentScore ?? o.voteCount}
                  </Text>
                </View>
              </View>
              {renderIntentRow(o)}
            </View>
          );
        })}
      </View>

      {/* 操作区 */}
      {isOpen && (
        <View className={styles.actions}>
          <Button
            type='primary'
            size='lg'
            block
            loading={submitting}
            disabled={!changed}
            onClick={submit}
          >
            {vote.myOptionIds && vote.myOptionIds.length > 0 ? '改票' : '投票'}
          </Button>
        </View>
      )}

      {/* 日期投票：得定日期 → 发起人可定为出行日期 */}
      {vote.status === 'closed' && isDateVote && vote.resultDateStart && (
        <View className={styles.resultCard}>
          <Text className={styles.resultLabel}>得定日期</Text>
          <Text className={styles.resultValue}>
            {vote.resultDateStart} ~ {vote.resultDateEnd || vote.resultDateStart}
          </Text>
          {isCreator && (
            <View className={styles.resultBtnWrap}>
              <Button
                type='accent'
                size='lg'
                block
                loading={settingDates}
                onClick={applyDates}
              >
                定为出行日期
              </Button>
            </View>
          )}
        </View>
      )}

      {/* 选项投票：胜出项写入行程（日期投票改用「定为出行日期」，不写行程项） */}
      {vote.status === 'closed' && !isDateVote && vote.resultOptionId && isCreator && !written && tripId && (
        <View className={styles.actions}>
          <Button type='accent' size='lg' block onClick={writeToItinerary}>
            将「{vote.options.find((o) => o.id === vote.resultOptionId)?.label}」写入行程
          </Button>
        </View>
      )}

      <View className={styles.shareArea}>
        {process.env.TARO_ENV === 'weapp' ? (
          <TaroButton className={styles.shareBtn} openType='share'>
            <Icon name='users' size={26} color='#2E4B3F' />
            <Text className={styles.shareBtnText}>转发给搭子投票</Text>
          </TaroButton>
        ) : (
          <Button type='secondary' size='md' block icon='link' onClick={copyVoteInvite}>
            复制群投票邀请
          </Button>
        )}
      </View>
    </View>
  );
};

export default VoteDetailPage;
