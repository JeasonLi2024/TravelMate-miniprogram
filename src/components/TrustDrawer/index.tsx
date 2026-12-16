import React from 'react';
import { View, Text, Image } from '@tarojs/components';
import Icon from '@/components/Icon';
import MemberName from '@/components/MemberName';
import { SLEEP_STYLE_LABELS } from '@/utils/matchScore';
import type { MemberRatingSummary, TripMember } from '@/types';
import { trustMetaOf } from '@/utils/trust';
import styles from './index.module.scss';

interface Props {
  member: TripMember;
  /** 本行程互评聚合（可能无） */
  summary?: MemberRatingSummary;
  onClose: () => void;
}

const fmtDate = (iso?: string) => (iso ? String(iso).slice(0, 10) : '');

/** 靠谱档案半屏抽屉 */
const TrustDrawer: React.FC<Props> = ({ member, summary, onClose }) => {
  const meta = trustMetaOf(member.trustProfile);
  const completed = member.trustProfile?.completedTrips || 0;
  const lastTripAt = fmtDate(member.trustProfile?.lastTripAt);
  const hasSummary = summary && summary.count > 0;
  const sleepLabel = member.sleepStyle ? SLEEP_STYLE_LABELS[member.sleepStyle] : '';
  const hasSocialTags = Boolean(
    member.university || member.homeCity || sleepLabel || member.mbti
  );

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <View className={styles.head}>
          <Text className={styles.title}>靠谱档案</Text>
          <View className={styles.close} onClick={onClose}>
            <Icon name='close' size={28} color='#8B857A' />
          </View>
        </View>

        <View className={styles.profileCard}>
          <View className={styles.profileHead}>
            {member.avatarUrl ? (
              <Image className={styles.avatar} src={member.avatarUrl} />
            ) : (
              <View className={styles.avatarFallback}>
                <Text className={styles.avatarText}>{member.nickname.slice(0, 1)}</Text>
              </View>
            )}
            <View className={styles.nameCol}>
              <MemberName
                nickname={member.nickname}
                identity={member.identity}
                iconSize={30}
                textClassName={styles.nickname}
              />
              <Text className={`${styles.starLabel} ${meta.rated ? styles.starLabelOn : ''}`}>
                {meta.label}
              </Text>
            </View>
          </View>

          {hasSocialTags && (
            <View className={styles.socialTagRow}>
              {member.university && (
                <View className={styles.socialTagPrimary}>
                  <Text className={styles.socialTagPrimaryText}>{member.university}</Text>
                </View>
              )}
              {member.homeCity && (
                <View className={styles.socialTag}>
                  <Text className={styles.socialTagText}>{member.homeCity}</Text>
                </View>
              )}
              {sleepLabel && (
                <View className={styles.socialTag}>
                  <Text className={styles.socialTagText}>{sleepLabel}</Text>
                </View>
              )}
              {member.mbti && (
                <View className={styles.socialTag}>
                  <Text className={styles.socialTagText}>{member.mbti}</Text>
                </View>
              )}
            </View>
          )}

          {meta.rated && meta.star !== null && (
            <View className={styles.scoreRow}>
              <View className={styles.scoreBig}>
                <Icon name='star-fill' size={44} color='#B98E5F' />
                <Text className={styles.scoreNum}>{meta.star}</Text>
              </View>
              <Text className={styles.scoreHint}>来自 {completed} 次同行搭子的互评</Text>
            </View>
          )}

          <View className={styles.statRow}>
            <View className={styles.statCell}>
              <Text className={styles.statNum}>{completed}</Text>
              <Text className={styles.statLabel}>完成行程</Text>
            </View>
            <View className={styles.statCell}>
              <Text className={styles.statNum}>{hasSummary ? `${summary!.avgStar}` : '—'}</Text>
              <Text className={styles.statLabel}>本行程评分</Text>
            </View>
            <View className={styles.statCell}>
              <Text className={styles.statNum}>{lastTripAt || '—'}</Text>
              <Text className={styles.statLabel}>最近同行</Text>
            </View>
          </View>

          {hasSummary ? (
            <View className={styles.dimsBox}>
              <View className={styles.dimRow}>
                <Text className={styles.dimLabel}>准点靠谱</Text>
                <View className={styles.dimTrack}>
                  <View className={styles.dimFill} style={{ width: `${(summary!.punctual / 5) * 100}%` }} />
                </View>
                <Text className={styles.dimVal}>{summary!.punctual}</Text>
              </View>
              <View className={styles.dimRow}>
                <Text className={styles.dimLabel}>好相处</Text>
                <View className={styles.dimTrack}>
                  <View className={styles.dimFill} style={{ width: `${(summary!.friendly / 5) * 100}%` }} />
                </View>
                <Text className={styles.dimVal}>{summary!.friendly}</Text>
              </View>
              <View className={styles.dimRow}>
                <Text className={styles.dimLabel}>安全意识</Text>
                <View className={styles.dimTrack}>
                  <View className={styles.dimFill} style={{ width: `${(summary!.safety / 5) * 100}%` }} />
                </View>
                <Text className={styles.dimVal}>{summary!.safety}</Text>
              </View>
              <Text className={styles.dimsHint}>本行程 {summary!.count} 位搭子的互评均分</Text>
            </View>
          ) : (
            <Text className={styles.noSummary}>本行程还没有互评，结束后别忘了给搭子打个分</Text>
          )}
        </View>

        <Text className={styles.foot}>
          {meta.isNewcomer ? '新搭子：完成 2 次同行并获互评后展示星级' : '评分仅来自同行成员互评，外人不可见明细'}
        </Text>
      </View>
    </View>
  );
};

export default TrustDrawer;
