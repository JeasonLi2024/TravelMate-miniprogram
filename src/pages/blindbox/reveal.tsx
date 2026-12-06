import React, { useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useRouter, useShareAppMessage } from '@tarojs/taro';
import Button from '@/components/Button';
import Icon, { type IconName } from '@/components/Icon';
import BlindboxCard from '@/components/BlindboxCard';
import { aiApi } from '@/services/api';
import type { BlindBoxReveal } from '@/types';
import type { BlindboxConstraints } from '@/types/blindbox';
import styles from './reveal.module.scss';

type Phase = 'idle' | 'flipping' | 'teaser' | 'revealed';

/** 揭晓结果（R5-M2：随返回体回填 constraints，揭晓页不依赖路由参数） */
type RevealResult = BlindBoxReveal & { constraints?: BlindboxConstraints | null };

/** 固定伪随机粒子轨迹（24 枚金色粒子） */
const PARTICLES = Array.from({ length: 24 }, (_, i) => {
  const angle = (i / 24) * Math.PI * 2;
  const dist = 140 + ((i * 37) % 80);
  return {
    tx: Math.round(Math.cos(angle) * dist),
    ty: Math.round(Math.sin(angle) * dist),
    delay: ((i * 13) % 10) * 40,
    size: 8 + ((i * 7) % 3) * 4
  };
});

const BOXES: { icon: IconName; tint: string }[] = [
  { icon: 'gift', tint: '#B98E5F' },
  { icon: 'toolbox', tint: '#2E4B3F' },
  { icon: 'carousel', tint: '#C99143' }
];

const RevealPage: React.FC = () => {
  const router = useRouter();
  const blindboxId = router.params.blindboxId || '';
  // R5-M2 记录续开：budget/days 路由参数改为可选，constraints 从 reveal 返回体回填
  const routeBudget = decodeURIComponent(router.params.budget || '');
  const routeDays = router.params.days ? Number(router.params.days) || 0 : 0;

  const [phase, setPhase] = useState<Phase>('idle');
  const [picked, setPicked] = useState(-1);
  const [flipStage, setFlipStage] = useState<'none' | 'out' | 'in'>('none');
  const [result, setResult] = useState<RevealResult | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [wxacodeBase64, setWxacodeBase64] = useState('');
  const [cardLoading, setCardLoading] = useState(false);

  // R5-M2 分享：只带抽取入口，不携带 blindboxId（保持密封与归属）
  useShareAppMessage(() => ({
    title: '我抽到了一个旅行盲盒，猜猜是哪里',
    path: '/pages/blindbox/draw'
  }));

  /** 约束上下文：constraints 优先，路由参数兜底（都可能缺省） */
  const contextOf = (r: RevealResult | null) => {
    const ctx = r && r.constraints;
    return {
      budget: (ctx && ctx.budget) || routeBudget,
      days: (ctx && ctx.days) || routeDays
    };
  };

  const openBox = (idx: number) => {
    if (phase !== 'idle' || !blindboxId) return;
    setPicked(idx);
    setFlipStage('out');
    setPhase('flipping');
    // 揭晓请求与动画并行；动画播完前不展示结果（公平性与体验）
    const revealPromise = aiApi.reveal(blindboxId).catch(() => null);
    // 2D 压扁翻面：模拟器对 preserve-3d/backface 支持不完整，弃用双面 3D 结构
    setTimeout(() => setFlipStage('in'), 380);
    setTimeout(() => setPhase('teaser'), 1500);
    setTimeout(async () => {
      const res = await revealPromise;
      if (!res) {
        Taro.showToast({ title: '开盒失败，请重试', icon: 'none' });
        setPhase('idle');
        setPicked(-1);
        setFlipStage('none');
        return;
      }
      setResult(res);
      setPhase('revealed');
    }, 2700);
  };

  const onCreateTrip = () => {
    if (!result) return;
    const { budget, days } = contextOf(result);
    const params = [
      `city=${encodeURIComponent(result.city)}`,
      `name=${encodeURIComponent(result.city)}`,
      'source=blindbox',
      `refId=${blindboxId}`
    ];
    if (budget) params.push(`budget=${encodeURIComponent(budget)}`);
    if (days > 0) params.push(`days=${days}`);
    Taro.navigateTo({ url: `/pages/trip/create?${params.join('&')}` });
  };

  const onRedraw = () => {
    Taro.redirectTo({ url: '/pages/blindbox/draw' });
  };

  const onCloseCard = () => setCardOpen(false);

  /** 生成分享卡：小程序码获取失败时降级为无码版本，不阻断卡片生成 */
  const onOpenCard = () => {
    setCardOpen(true);
    if (wxacodeBase64 || cardLoading) return;
    setCardLoading(true);
    aiApi
      .getWxacode()
      .then((res) => setWxacodeBase64(res.base64 || ''))
      .catch((e) => {
        console.error('[reveal] 小程序码获取失败，分享卡降级为无码版本:', e?.message || e);
        setWxacodeBase64('');
      })
      .finally(() => setCardLoading(false));
  };

  // 揭晓后的约束副标题（缺省项自动省略）
  const ctx = contextOf(result);
  const subParts = [ctx.budget, ctx.days > 0 ? `${ctx.days} 天` : '', '说走就走'].filter(Boolean);

  return (
    <View className={styles.page}>
      <View className={styles.header}>
        <Text className={styles.title}>
          {phase === 'revealed' ? '这就是你的目的地' : '盒子已经备好'}
        </Text>
        <Text className={styles.sub}>
          {phase === 'revealed'
            ? subParts.join(' · ')
            : '点开其中一个，答案只有一次'}
        </Text>
      </View>

      {/* 三盒区域 */}
      {(phase === 'idle' || phase === 'flipping') && (
        <View className={styles.boxRow}>
          {BOXES.map((b, i) => (
            <View
              key={i}
              className={`${styles.boxPersp} ${picked === i ? styles.boxPicked : ''}`}
              onClick={() => openBox(i)}
            >
              {picked === i && (
                <View className={styles.particles}>
                  {PARTICLES.map((p, pi) => (
                    <View
                      key={pi}
                      className={styles.particle}
                      style={{
                        '--tx': `${p.tx}rpx`,
                        '--ty': `${p.ty}rpx`,
                        width: `${p.size}rpx`,
                        height: `${p.size}rpx`,
                        animationDelay: `${p.delay}ms`
                      } as any}
                    />
                  ))}
                </View>
              )}
              <View
                className={`${styles.boxInner} ${
                  picked === i && flipStage === 'out' ? styles.boxFlipOut : ''
                } ${picked === i && flipStage === 'in' ? styles.boxFlipIn : ''} ${
                  phase === 'flipping' && picked !== i ? styles.boxDim : ''
                }`}
              >
                {picked === i && flipStage === 'in' ? (
                  <View className={styles.boxFaceBack}>
                    <Icon name='sparkles' size={96} color='#C99143' className={styles.boxIcon} />
                  </View>
                ) : (
                  <View className={styles.boxFace}>
                    <Icon name={b.icon} size={96} color={b.tint} className={styles.boxIcon} />
                  </View>
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      {/* 悬念文案 */}
      {phase === 'teaser' && result && (
        <View className={styles.teaser}>
          <Text className={styles.teaserText}>{result.teaser}</Text>
        </View>
      )}
      {phase === 'teaser' && !result && (
        <View className={styles.teaser}>
          <Text className={styles.teaserText}>那里有一段旅途，正等着被你命名…</Text>
        </View>
      )}

      {/* 揭晓结果 */}
      {phase === 'revealed' && result && (
        <View className={styles.result}>
          <Text className={styles.city}>{result.city}</Text>
          <View className={styles.highlights}>
            {result.highlights.map((h, i) => (
              <View key={i} className={styles.highlight}>
                <Text className={styles.highlightMark}>{i + 1}</Text>
                <Text className={styles.highlightText}>{h}</Text>
              </View>
            ))}
          </View>
          <View className={styles.btns}>
            <Button type='primary' size='lg' block onClick={onCreateTrip}>
              满意，一键创建出行
            </Button>
            <View style={{ height: 24 }} />
            <Button type='accent' size='lg' block onClick={onOpenCard}>
              生成分享卡
            </Button>
            <View style={{ height: 24 }} />
            <Button type='secondary' size='lg' block onClick={onRedraw}>
              不满意，再抽一次
            </Button>
          </View>
        </View>
      )}

      {/* R5-M2 分享卡浮层（canvas 2d 之后是正常文档流的操作区，AGENTS 1.9） */}
      {phase === 'revealed' && result && cardOpen && (
        <BlindboxCard
          city={result.city}
          teaser={result.teaser}
          highlights={result.highlights}
          wxacodeBase64={wxacodeBase64}
          onClose={onCloseCard}
        />
      )}

      <Text className={styles.notice}>盲盒结果为灵感推荐，不构成消费承诺</Text>
    </View>
  );
};

export default RevealPage;
