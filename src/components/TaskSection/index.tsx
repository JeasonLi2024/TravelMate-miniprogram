import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Image } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Icon, { type IconName } from '@/components/Icon';
import Tag from '@/components/Tag';
import { callFunction } from '@/services/cloud';
import styles from './index.module.scss';

/** trip_tasks 集合行（本地最小契约；类型层由并行任务负责，不依赖 types/index.ts） */
export interface TripTaskRow {
  _id: string;
  tripId: string;
  title: string;
  assigneeOpenid?: string;
  dueAt?: string;
  done: boolean;
  doneAt?: string;
  createdBy?: string;
  createdAt?: string;
}

/** 成员最小结构（结构兼容 TripMember，避免依赖 types/index.ts） */
interface MemberLite {
  openid: string;
  nickname: string;
  avatarUrl?: string;
}

interface Props {
  tripId: string;
  /** 指派候选：出行成员 */
  members: MemberLite[];
  meOpenid?: string;
  /** 父级递增触发重新拉取（页面 onShow 刷新） */
  refreshKey?: number;
}

/** 模板任务（R5 §6.3）：一键创建、不指派 */
const TASK_TEMPLATES: { title: string; icon: IconName }[] = [
  { title: '订酒店', icon: 'hotel' },
  { title: '租车', icon: 'car' },
  { title: '买票', icon: 'ticket' },
  { title: '做攻略', icon: 'compass' },
  { title: '收身份证', icon: 'id' }
];

/** 行程分工区（R5 §6.3）：模板任务 + 指派 + 完成；被指派给自己的任务高亮 */
const TaskSection: React.FC<Props> = ({ tripId, members, meOpenid, refreshKey = 0 }) => {
  const [tasks, setTasks] = useState<TripTaskRow[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adding, setAdding] = useState('');
  const [togglingId, setTogglingId] = useState('');
  const [assigningId, setAssigningId] = useState('');
  /** 正在为哪条任务挑成员（null 时关闭指派面板） */
  const [pickerTaskId, setPickerTaskId] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await callFunction<TripTaskRow[]>('trips', {
        action: 'listTasks',
        payload: { tripId }
      });
      setTasks(Array.isArray(list) ? list : []);
      setLoadFailed(false);
    } catch (e) {
      console.error('[TaskSection.listTasks]', e);
      setLoadFailed(true);
    }
  }, [tripId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  /** 模板一键创建（未指派）；同名待办去重防连点 */
  const addByTemplate = async (title: string) => {
    if (adding) return;
    if (tasks.some((t) => !t.done && t.title === title)) {
      Taro.showToast({ title: '已有同名待办', icon: 'none' });
      return;
    }
    setAdding(title);
    try {
      await callFunction('trips', {
        action: 'addTask',
        payload: { tripId, title }
      });
      Taro.showToast({ title: '已创建', icon: 'success' });
      await load();
    } catch (e: any) {
      console.error('[TaskSection.addTask]', e);
      Taro.showToast({ title: e?.message || '创建失败', icon: 'none' });
    } finally {
      setAdding('');
    }
  };

  /** 完成 / 重开 */
  const toggle = async (t: TripTaskRow) => {
    if (togglingId) return;
    setTogglingId(t._id);
    try {
      await callFunction('trips', {
        action: 'toggleTask',
        payload: { taskId: t._id, done: !t.done }
      });
      setTasks((prev) =>
        prev.map((x) => (x._id === t._id ? { ...x, done: !t.done } : x))
      );
    } catch (e: any) {
      console.error('[TaskSection.toggleTask]', e);
      Taro.showToast({ title: e?.message || '操作失败', icon: 'none' });
    } finally {
      setTogglingId('');
    }
  };

  /** 指派给成员（assignTask 云端同时写站内提醒） */
  const assign = async (taskId: string, assigneeOpenid: string) => {
    if (assigningId) return;
    setAssigningId(taskId);
    try {
      await callFunction('trips', {
        action: 'assignTask',
        payload: { taskId, assigneeOpenid }
      });
      setTasks((prev) =>
        prev.map((x) => (x._id === taskId ? { ...x, assigneeOpenid } : x))
      );
      Taro.showToast({ title: '已指派', icon: 'success' });
    } catch (e: any) {
      console.error('[TaskSection.assignTask]', e);
      Taro.showToast({ title: e?.message || '指派失败', icon: 'none' });
    } finally {
      setAssigningId('');
      setPickerTaskId('');
    }
  };

  const memberNameOf = (openid?: string) =>
    members.find((m) => m.openid === openid)?.nickname || '成员';

  const doneCount = tasks.filter((t) => t.done).length;
  const pickerTask = pickerTaskId
    ? tasks.find((t) => t._id === pickerTaskId) || null
    : null;

  return (
    <View className={styles.card}>
      {/* 区头 */}
      <View className={styles.head}>
        <Icon name='toolbox' size={44} color='#2E4B3F' />
        <Text className={styles.headTitle}>行程分工</Text>
        {tasks.length > 0 && (
          <Text className={styles.headCount}>
            {doneCount}/{tasks.length} 已完成
          </Text>
        )}
      </View>

      {/* 模板任务：一键创建（未指派） */}
      <View className={styles.chipRow}>
        {TASK_TEMPLATES.map((tpl) => (
          <View
            key={tpl.title}
            className={styles.chipWrap}
            onClick={() => addByTemplate(tpl.title)}
          >
            <Tag label={tpl.title} icon={tpl.icon} />
          </View>
        ))}
      </View>

      {/* 任务列表 */}
      {loadFailed ? (
        <View className={styles.failRow} onClick={load}>
          <Text className={styles.failText}>任务加载失败，点按重试</Text>
        </View>
      ) : tasks.length === 0 ? (
        <Text className={styles.emptyHint}>
          还没有任务，点上面的常用项一键创建
        </Text>
      ) : (
        <View className={styles.taskList}>
          {tasks.map((t) => {
            const mine = !!meOpenid && t.assigneeOpenid === meOpenid;
            return (
              <View
                key={t._id}
                className={`${styles.taskRow} ${mine ? styles.taskRowMine : ''}`}
              >
                {/* 完成勾选：64rpx 触达区 */}
                <View className={styles.doneBox} onClick={() => toggle(t)}>
                  <View
                    className={`${styles.doneCircle} ${t.done ? styles.doneCircleOn : ''}`}
                  >
                    {t.done && <Icon name='check' size={24} color='#FFFFFF' />}
                  </View>
                </View>

                <View className={styles.taskBody}>
                  <Text
                    className={`${styles.taskTitle} ${t.done ? styles.taskTitleDone : ''}`}
                  >
                    {t.title}
                  </Text>
                  {t.dueAt && <Text className={styles.dueText}>截止 {t.dueAt}</Text>}
                </View>

                {mine && <Text className={styles.mineBadge}>我的任务</Text>}

                {/* 指派入口：点按唤起成员选择面板 */}
                <View
                  className={`${styles.assignChip} ${t.assigneeOpenid ? styles.assignChipFilled : ''}`}
                  onClick={() => setPickerTaskId(t._id)}
                >
                  <Icon name='users' size={22} color={t.assigneeOpenid ? '#8B857A' : '#B98E5F'} />
                  <Text
                    className={
                      t.assigneeOpenid ? styles.assignName : styles.assignChipText
                    }
                  >
                    {t.assigneeOpenid ? memberNameOf(t.assigneeOpenid) : '指派'}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* 成员指派面板（半屏） */}
      {pickerTask && (
        <View className={styles.mask} onClick={() => setPickerTaskId('')}>
          <View className={styles.picker} onClick={(e) => e.stopPropagation()}>
            <View className={styles.head}>
              <View className={styles.titleRow}>
                <Icon name='users' size={32} color='#2E4B3F' />
                <Text className={styles.pickerTitle}>指派「{pickerTask.title}」</Text>
              </View>
              <View className={styles.close} onClick={() => setPickerTaskId('')}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>
            {members.length === 0 ? (
              <Text className={styles.emptyHint}>还没有其他成员可以指派</Text>
            ) : (
              members.map((m) => (
                <View
                  key={m.openid}
                  className={styles.memberRow}
                  onClick={() => assign(pickerTask._id, m.openid)}
                >
                  <Image className={styles.memberAvatar} src={m.avatarUrl || ''} />
                  <Text className={styles.memberName}>{m.nickname}</Text>
                  {m.openid === meOpenid && (
                    <Text className={styles.mineBadge}>我自己</Text>
                  )}
                  <Icon name='chevron-right' size={24} color='#B0A89A' />
                </View>
              ))
            )}
          </View>
        </View>
      )}
    </View>
  );
};

export default TaskSection;
