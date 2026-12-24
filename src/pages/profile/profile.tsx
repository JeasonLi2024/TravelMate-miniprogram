import React, { useRef, useState } from 'react';
import { View, Text, Image, Button, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import { useUserStore } from '@/stores/user';
import { useTripStore } from '@/stores/trip';
import Icon from '@/components/Icon';
import MemberName from '@/components/MemberName';
import { SLEEP_STYLE_LABELS } from '@/utils/matchScore';
import { TRIP_STATUS_META, avatar } from '@/utils/constants';
import type { TripStatus } from '@/types';
import styles from './profile.module.scss';

const STATUS_ORDER: TripStatus[] = ['planning', 'voting', 'ongoing', 'finished'];

/** 昵称 → 稳定数字 id（picsum 占位图需要数字 id；avatar(id: number) 的入参约定） */
const nicknameToPicId = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 1000;
  return hash;
};

const ProfilePage: React.FC = () => {
  const { user, interestTags, ensureLogin, updateProfile } = useUserStore();
  const { trips, fetchTrips } = useTripStore();
  const [aboutVisible, setAboutVisible] = useState(false);
  // 昵称草稿：受控 + onChange 同步，官方快捷填入（键盘上方微信昵称）才能被捕获
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [editingNickname, setEditingNickname] = useState(false);
  const [privacySaving, setPrivacySaving] = useState(false);

  useDidShow(() => {
    ensureLogin()
      .then((u) => setNicknameDraft(u.nickname || ''))
      .catch(() => undefined);
    fetchTrips().catch(() => undefined);
  });

  // 官方头像填写：weapp 下临时路径上传云存储（fileID 长期有效），H5 无此能力
  const handleChooseAvatar = (e: { detail?: { avatarUrl?: string } }) => {
    const tmpPath = e.detail?.avatarUrl;
    if (!tmpPath || !user) return;
    // 本地先即时显示，提升体验
    updateProfile({ avatarUrl: tmpPath }).catch(() => undefined);
    if (process.env.TARO_ENV === 'weapp') {
      const ext = (/\.(\w+)$/.exec(tmpPath) || [])[1] || 'png';
      Taro.showLoading({ title: '保存头像…', mask: true });
      Taro.cloud
        .uploadFile({
          cloudPath: `avatars/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`,
          filePath: tmpPath
        })
        .then((res) => updateProfile({ avatarUrl: res.fileID }))
        .catch(() => {
          Taro.showToast({ title: '头像保存失败，稍后重试', icon: 'none' });
        })
        .finally(() => Taro.hideLoading());
    }
  };

  // 官方昵称填写：键盘快捷填入微信昵称，失焦保存并退出编辑态
  const handleNicknameBlur = () => {
    setEditingNickname(false);
    const nickname = nicknameDraft.trim().slice(0, 20);
    if (!user || !nickname || nickname === user.nickname) {
      if (user?.nickname && !nickname) setNicknameDraft(user.nickname);
      return;
    }
    updateProfile({ nickname }).then(() => {
      Taro.showToast({ title: '昵称已保存', icon: 'success' });
    }).catch(() => {
      Taro.showToast({ title: '昵称保存失败', icon: 'none' });
    });
  };

  const goOnboarding = () =>
    Taro.navigateTo({ url: '/subpackages/social/pages/onboarding/index?from=profile' });

  const sleepStyle = user?.socialProfile?.sleepStyle;
  const sleepLabel = sleepStyle ? SLEEP_STYLE_LABELS[sleepStyle] : '';
  const schoolDisplay = user?.socialProfile?.university
    ? user.privacy?.hideSchoolFull
      ? `${user.socialProfile?.homeCity || user.travelProfile?.campusCity || '同城'}高校`
      : user.socialProfile.university
    : '未填写高校';

  const handleToggleHideSchool = async () => {
    if (!user || user.identity !== 'student' || privacySaving) return;
    const next = !user.privacy?.hideSchoolFull;
    setPrivacySaving(true);
    try {
      await useUserStore.getState().updateSocialProfile({
        identity: 'student',
        onboardingDone: user.onboardingDone ?? true,
        socialProfile: user.socialProfile,
        privacy: { ...(user.privacy || {}), hideSchoolFull: next }
      });
      Taro.showToast({
        title: next ? '已隐藏学校全称' : '已展示学校全称',
        icon: 'success'
      });
    } catch (err) {
      console.error('[profile] updateSocialProfile privacy failed:', err);
      Taro.showToast({ title: '隐私设置保存失败', icon: 'none' });
    } finally {
      setPrivacySaving(false);
    }
  };

  const counts = STATUS_ORDER.map((s) => ({
    key: s,
    label: TRIP_STATUS_META[s].label,
    color: TRIP_STATUS_META[s].color,
    count: trips.filter((t) => t.status === s).length
  }));

  const goInterests = () => Taro.navigateTo({ url: '/pages/interests/interests' });
  const goTrips = () => Taro.switchTab({ url: '/pages/index/index' });
  const goTravelProfile = () => Taro.navigateTo({ url: '/pages/profile/travel-profile' });
  const goBlindboxRecords = () =>
    Taro.navigateTo({ url: '/subpackages/review/pages/blindbox-records/index' });

  const clearCache = () => {
    Taro.showModal({
      title: '清除本地缓存',
      content: '将清除登录态与兴趣标签的本地记录，云端数据不受影响',
      confirmColor: '#2E4B3F',
      success: (res) => {
        if (res.confirm) {
          try {
            Taro.removeStorageSync('travelbuddy_user');
          } catch { /* ignore */ }
          Taro.showToast({ title: '已清除，重启生效', icon: 'none' });
        }
      }
    });
  };

  // 极简管理页隐藏入口（R5 §5.9）：版本号连点 7 次进入，1.5s 无操作重置；无任何视觉提示
  const versionTapRef = useRef<{ count: number; timer: ReturnType<typeof setTimeout> | null }>({
    count: 0,
    timer: null
  });
  const handleVersionTap = () => {
    const st = versionTapRef.current;
    st.count += 1;
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      st.count = 0;
      st.timer = null;
    }, 1500);
    if (st.count >= 7) {
      st.count = 0;
      if (st.timer) clearTimeout(st.timer);
      st.timer = null;
      Taro.navigateTo({ url: '/subpackages/admin/pages/index/index' }).catch(() => undefined);
    }
  };

  return (
    <View className={styles.page}>
      {/* 用户卡：官方头像/昵称填写能力 */}
      <View className={styles.userCard}>
        <Button
          className={styles.avatarButton}
          openType='chooseAvatar'
          onChooseAvatar={handleChooseAvatar}
        >
          <Image
            className={styles.avatar}
            src={user?.avatarUrl || avatar(nicknameToPicId(user?.nickname || 'guest'))}
            mode='aspectFill'
          />
          <View className={styles.avatarBadge}>
            <Icon name='camera' size={26} color='#2E4B3F' />
          </View>
        </Button>
        <View className={styles.userInfo}>
          {editingNickname ? (
            <Input
              className={styles.nicknameInput}
              type='nickname'
              focus
              value={nicknameDraft}
              placeholder='填写昵称'
              placeholderClass={styles.nicknamePlaceholder}
              maxlength={20}
              onInput={(e) => setNicknameDraft(e.detail.value)}
              onBlur={handleNicknameBlur}
            />
          ) : (
            <View className={styles.nicknameDisplayRow} onClick={() => setEditingNickname(true)}>
              <MemberName
                nickname={nicknameDraft || user?.nickname || '点击设置昵称'}
                identity={user?.identity}
                iconSize={34}
                textClassName={styles.nicknameDisplay}
              />
              <Icon name='edit' size={26} color='#8B857A' className={styles.nicknameEditIcon} />
            </View>
          )}
          <Text className={styles.uid}>
            兴趣标签 {interestTags.length} 个 · 出行 {trips.length} 次 · 点头像和昵称可修改
          </Text>
        </View>
      </View>

      {/* 个人社交名片 */}
      <View className={styles.socialCard}>
        <View className={styles.socialHead}>
          <Text className={styles.socialTitle}>社交名片</Text>
          <View className={styles.socialEditBtn} onClick={goOnboarding}>
            <Icon name='edit' size={22} color='#2E4B3F' />
            <Text className={styles.socialEditText}>编辑身份与名片</Text>
          </View>
        </View>

        {user?.identity === 'student' ? (
          <View className={styles.socialTagRow}>
            <View className={styles.socialTagPrimary}>
              <Text className={styles.socialTagPrimaryText}>{schoolDisplay}</Text>
            </View>
            {user.socialProfile?.gradeOrRole && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{user.socialProfile.gradeOrRole}</Text>
              </View>
            )}
            {sleepLabel && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{sleepLabel}</Text>
              </View>
            )}
            {user.socialProfile?.mbti && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{user.socialProfile.mbti}</Text>
              </View>
            )}
          </View>
        ) : user?.identity === 'public' ? (
          <View className={styles.socialTagRow}>
            <View className={styles.socialTagPrimary}>
              <Text className={styles.socialTagPrimaryText}>
                {user.socialProfile?.homeCity || '未设置常住城'}
              </Text>
            </View>
            {user.socialProfile?.gradeOrRole && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{user.socialProfile.gradeOrRole}</Text>
              </View>
            )}
            {sleepLabel && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{sleepLabel}</Text>
              </View>
            )}
            {user.socialProfile?.mbti && (
              <View className={styles.socialTag}>
                <Text className={styles.socialTagText}>{user.socialProfile.mbti}</Text>
              </View>
            )}
          </View>
        ) : (
          <Text className={styles.socialEmptyHint}>
            还没设置身份与作息名片，点击右上角 30 秒完善
          </Text>
        )}

        {user?.identity === 'student' && (
          <View className={styles.privacyRow} onClick={handleToggleHideSchool}>
            <View className={styles.privacyLeft}>
              <Text className={styles.privacyTitle}>对外隐藏学校全称</Text>
              <Text className={styles.privacySub}>对外展示：{schoolDisplay}</Text>
            </View>
            <View
              className={`${styles.switchTrack} ${
                user.privacy?.hideSchoolFull ? styles.switchTrackOn : ''
              }`}
            >
              <View
                className={`${styles.switchThumb} ${
                  user.privacy?.hideSchoolFull ? styles.switchThumbOn : ''
                }`}
              />
            </View>
          </View>
        )}
      </View>

      {/* 出行统计 */}
      <View className={styles.statCard} onClick={goTrips}>
        {counts.map((c) => (
          <View key={c.key} className={styles.statCell}>
            <Text className={styles.statNum} style={{ color: c.color }}>
              {c.count}
            </Text>
            <Text className={styles.statLabel}>{c.label}</Text>
          </View>
        ))}
      </View>

      {/* 兴趣标签入口 */}
      <View className={styles.cell} onClick={goInterests}>
        <View className={styles.cellLeft}>
          <Icon name='tag' size={32} color='#2E4B3F' className={styles.cellIcon} />
          <Text className={styles.cellTitle}>兴趣标签管理</Text>
        </View>
        <View className={styles.cellArrow}>
          <Text>{interestTags.length || 0} 个</Text>
          <Icon name='chevron-right' size={24} color='#B0A89A' />
        </View>
      </View>

      {/* 旅行偏好入口 */}
      <View className={styles.cell} onClick={goTravelProfile}>
        <View className={styles.cellLeft}>
          <Icon name='target' size={32} color='#2E4B3F' className={styles.cellIcon} />
          <Text className={styles.cellTitle}>旅行偏好</Text>
        </View>
        <View className={styles.cellArrow}>
          {user?.travelProfile && <Text>已设置</Text>}
          <Icon name='chevron-right' size={24} color='#B0A89A' />
        </View>
      </View>

      {/* 盲盒记录入口（个人档案与续开中心） */}
      <View className={styles.cell} onClick={goBlindboxRecords}>
        <View className={styles.cellLeft}>
          <Icon name='gift' size={32} color='#2E4B3F' className={styles.cellIcon} />
          <Text className={styles.cellTitle}>盲盒记录</Text>
        </View>
        <View className={styles.cellArrow}>
          <Text>已开 / 待开</Text>
          <Icon name='chevron-right' size={24} color='#B0A89A' />
        </View>
      </View>

      {/* 设置区 */}
      <View className={styles.cell} onClick={() => setAboutVisible(true)}>
        <View className={styles.cellLeft}>
          <Icon name='book' size={32} color='#2E4B3F' className={styles.cellIcon} />
          <Text className={styles.cellTitle}>关于轻行搭子</Text>
        </View>
        <View className={styles.cellArrow}>
          <Icon name='chevron-right' size={24} color='#B0A89A' />
        </View>
      </View>

      <View className={styles.cell} onClick={clearCache}>
        <View className={styles.cellLeft}>
          {/* color 与 $color-error 同值（Icon 组件属性无法引用 SCSS 变量） */}
          <Icon name='trash' size={32} color='#C25B4E' className={styles.cellIcon} />
          <Text className={styles.cellTitle}>清除本地缓存</Text>
        </View>
        <View className={styles.cellArrow}>
          <Icon name='chevron-right' size={24} color='#B0A89A' />
        </View>
      </View>

      <View className={styles.cellLast} onClick={handleVersionTap}>
        <Text className={styles.version}>轻行搭子 v1.0.0 · 灵感与搭子，都值得认真对待</Text>
      </View>

      {aboutVisible && (
        <View className={styles.modalMask} onClick={() => setAboutVisible(false)}>
          <View className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <Text className={styles.modalTitle}>轻行搭子</Text>
            <Text className={styles.modalBody}>
              一个为结伴出行而生的手账小程序。兴趣推荐、旅游盲盒、投票决策、AI 攻略、行中打卡与行后回忆，把一场出行从念头到纪念都装进来。
            </Text>
            <Text className={styles.modalNote}>虚构演示应用 · 不含真实品牌</Text>
            <View className={styles.modalBtn} onClick={() => setAboutVisible(false)}>
              <Text className={styles.modalBtnText}>知道了</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default ProfilePage;
