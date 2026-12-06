import React, { useState } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Tag from '@/components/Tag';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { INTEREST_TAGS, MIN_INTEREST_TAGS } from '@/utils/constants';
import { useUserStore } from '@/stores/user';
import styles from './interests.module.scss';

/** 自定义标签约束：字数与数量上限（与云函数 login/saveTags 的清洗规则一致） */
const CUSTOM_TAG_MAX_LEN = 6;
const CUSTOM_TAG_MAX_COUNT = 10;

const InterestsPage: React.FC = () => {
  const { interestTags, customTags, saveTags, ensureLogin } = useUserStore();
  const [selected, setSelected] = useState<string[]>([]);
  const [customDraft, setCustomDraft] = useState<string[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [saving, setSaving] = useState(false);

  useDidShow(() => {
    ensureLogin()
      .then(() => {
        setSelected([...interestTags]);
        setCustomDraft([...customTags]);
      })
      .catch(() => undefined);
  });

  const toggle = (label: string) => {
    setSelected((prev) =>
      prev.includes(label) ? prev.filter((t) => t !== label) : [...prev, label]
    );
  };

  /** 新增自定义标签：去重、限长、限量，成功后自动选中 */
  const onAddCustom = () => {
    const label = inputValue.trim();
    if (!label) return;
    if (label.length > CUSTOM_TAG_MAX_LEN) {
      Taro.showToast({ title: `自定义标签不超过 ${CUSTOM_TAG_MAX_LEN} 个字`, icon: 'none' });
      return;
    }
    const existsPreset = INTEREST_TAGS.some((t) => t.label === label);
    const existsCustom = customDraft.includes(label);
    if (existsPreset || existsCustom) {
      Taro.showToast({ title: '已经有这个标签啦', icon: 'none' });
      return;
    }
    if (customDraft.length >= CUSTOM_TAG_MAX_COUNT) {
      Taro.showToast({ title: `自定义标签最多 ${CUSTOM_TAG_MAX_COUNT} 个`, icon: 'none' });
      return;
    }
    setCustomDraft((prev) => [...prev, label]);
    setSelected((prev) => (prev.includes(label) ? prev : [...prev, label]));
    setInputValue('');
  };

  /** 删除自定义标签：同时从已选中移除 */
  const onRemoveCustom = (label: string) => {
    setCustomDraft((prev) => prev.filter((t) => t !== label));
    setSelected((prev) => prev.filter((t) => t !== label));
  };

  const onSave = async () => {
    setSaving(true);
    try {
      await saveTags(selected, customDraft);
      Taro.showToast({ title: '已保存', icon: 'success' });
      // 页面栈只有 1 层时 navigateBack 会报错，改为 reLaunch（AGENTS 1.3）
      setTimeout(() => {
        if (Taro.getCurrentPages().length > 1) Taro.navigateBack();
        else Taro.reLaunch({ url: '/pages/discover/discover' });
      }, 600);
    } catch {
      Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
    } finally {
      setSaving(false);
    }
  };

  const enough = selected.length >= MIN_INTEREST_TAGS;

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>你的旅行口味</Text>
        <Text className={styles.sub}>
          已选 {selected.length} 个
          {!enough && ` · 至少 ${MIN_INTEREST_TAGS} 个，AI 灵感才够准`}
        </Text>
      </View>

      {/* 预设标签：三列等宽网格，列列对齐（AGENTS 1.3 不重叠不错位） */}
      <View className={styles.chipGrid}>
        {INTEREST_TAGS.map((t) => (
          <Tag
            key={t.label}
            label={t.label}
            icon={t.icon}
            block
            selected={selected.includes(t.label)}
            onClick={() => toggle(t.label)}
          />
        ))}
      </View>

      {/* 自定义标签：同样三列对齐，可增可删 */}
      <View className={styles.customSection}>
        <View className={styles.customHead}>
          <Text className={styles.customTitle}>自定义标签</Text>
          <Text className={styles.customSub}>
            你的独特口味（{customDraft.length}/{CUSTOM_TAG_MAX_COUNT}）
          </Text>
        </View>

        {customDraft.length > 0 && (
          <View className={styles.chipGrid}>
            {customDraft.map((label) => (
              <Tag
                key={label}
                label={label}
                block
                selected={selected.includes(label)}
                onClick={() => toggle(label)}
                onRemove={() => onRemoveCustom(label)}
              />
            ))}
          </View>
        )}

        <View className={styles.addRow}>
          <Input
            className={styles.addInput}
            value={inputValue}
            placeholder={`如：赶海、追极光（≤${CUSTOM_TAG_MAX_LEN} 字）`}
            placeholderClass={styles.addPlaceholder}
            maxlength={CUSTOM_TAG_MAX_LEN}
            confirmType='done'
            onInput={(e) => setInputValue(e.detail.value)}
            onConfirm={onAddCustom}
          />
          <View
            className={`${styles.addBtn} ${inputValue.trim() ? '' : styles.addBtnDisabled}`}
            onClick={onAddCustom}
          >
            <Icon name='plus' size={24} color='#FFFFFF' />
            <Text className={styles.addBtnText}>添加</Text>
          </View>
        </View>
      </View>

      {!enough && (
        <Text className={styles.tip}>
          再选几个标签，灵感更准（如：美食寻味 / 人文古迹）
        </Text>
      )}

      <View className={styles.footer}>
        <Button
          type='primary'
          size='lg'
          block
          loading={saving}
          disabled={selected.length === 0}
          onClick={onSave}
        >
          保存标签
        </Button>
      </View>
    </View>
  );
};

export default InterestsPage;
