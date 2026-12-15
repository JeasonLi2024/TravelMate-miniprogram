import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, Canvas } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import {
  saveCanvasToAlbum,
  downloadDataUrlPng,
  loadBrowserImage,
  queryCanvas2dNode,
  wrapCanvasText,
  roundRectPath
} from '@/utils/canvasExport';
import styles from './index.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

// 画布逻辑尺寸（px）
const W = 750;
const H = 1000;

// canvas 无法引用 SCSS 变量，写与令牌同值的字面量（AGENTS 1.2 例外，注明对应令牌）
const COLORS = {
  bg: '#F3E9D2', // $color-bg-parchment 羊皮纸底
  primary: '#2E4B3F', // $color-primary 墨绿
  accent: '#B98E5F', // $color-accent 赭石金
  text: '#33302B', // $color-text-primary 墨色
  sub: '#8B857A', // $color-text-secondary 灰褐
  white: '#FFFDF7'
};

interface Props {
  city: string;
  teaser: string;
  highlights: string[];
  /** 小程序码 base64；为空时不绘制二维码块（降级可辨识） */
  wxacodeBase64?: string;
  onClose: () => void;
}

const CANVAS_ID = 'blindboxCard';

/** 盲盒分享卡共用纯绘制函数（weapp Canvas 2D 与 H5 离屏 HTMLCanvasElement 共用） */
async function renderBlindboxCard(
  ctx: any,
  city: string,
  teaser: string,
  highlights: string[],
  wxacodeBase64: string,
  loadImgFn: (src: string) => Promise<any>
): Promise<void> {
  // 羊皮纸底 + 双线装饰边框
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 28, 28, W - 56, H - 56, 24);
  ctx.stroke();
  ctx.lineWidth = 1;
  roundRectPath(ctx, 40, 40, W - 80, H - 80, 18);
  ctx.stroke();

  // 顶部标签
  ctx.fillStyle = COLORS.accent;
  ctx.textAlign = 'center';
  ctx.font = '28px "PingFang SC", sans-serif';
  ctx.fillText('旅 行 盲 盒', W / 2, 140);

  // 城市大字（衬线感，AGENTS 1.1）
  ctx.fillStyle = COLORS.primary;
  ctx.font = 'bold 108px "Times New Roman", "Songti SC", "SimSun", serif';
  ctx.fillText(city || '未知目的地', W / 2, 270);

  // 分隔线
  ctx.strokeStyle = 'rgba(185,142,95,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(120, 330);
  ctx.lineTo(W - 120, 330);
  ctx.stroke();

  // 悬念文案（≤3 行）
  ctx.fillStyle = COLORS.text;
  ctx.font = '30px "PingFang SC", sans-serif';
  const teaserLines = wrapCanvasText(ctx, teaser || '', W - 200, 3);
  teaserLines.forEach((l, i) => {
    ctx.fillText(l, W / 2, 396 + i * 48);
  });

  // 三亮点（金色圆点分隔，逐行绘制）
  ctx.textAlign = 'left';
  ctx.font = '28px "PingFang SC", sans-serif';
  let hy = 596;
  (highlights || []).slice(0, 3).forEach((h) => {
    const lines = wrapCanvasText(ctx, h, 420, 2);
    lines.forEach((l, i) => {
      if (i === 0) {
        ctx.fillStyle = COLORS.accent;
        ctx.beginPath();
        ctx.arc(150, hy - 10, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = COLORS.text;
      ctx.fillText(l, 172, hy);
      hy += 44;
    });
    hy += 20;
  });

  // 结语
  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.sub;
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText('— 出行搭子 · 旅行盲盒 —', W / 2, 940);

  // 小程序码（base64 为空则整块省略：降级但功能完整）
  if (wxacodeBase64) {
    try {
      const img = await loadImgFn(`data:image/png;base64,${wxacodeBase64}`);
      ctx.fillStyle = COLORS.white;
      roundRectPath(ctx, 524, 748, 180, 208, 12);
      ctx.fill();
      ctx.drawImage(img, 554, 768, 120, 120);
      ctx.fillStyle = COLORS.sub;
      ctx.font = '20px "PingFang SC", sans-serif';
      ctx.fillText('扫码再抽一个', 614, 928);
    } catch (qrErr: any) {
      console.warn('[BlindboxCard] 小程序码绘制失败，降级为无码版本:', qrErr?.message || qrErr);
    }
  }
}

const BlindboxCard: React.FC<Props> = ({ city, teaser, highlights, wxacodeBase64 = '', onClose }) => {
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [h5DataUrl, setH5DataUrl] = useState('');
  const canvasNodeRef = useRef<any>(null);

  const loadWeappImage = (canvas: any, src: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  const drawWeapp = async () => {
    try {
      const canvas = await queryCanvas2dNode(`#${CANVAS_ID}`);
      if (!canvas) return;
      canvasNodeRef.current = canvas;
      const dpr = Taro.getWindowInfo().pixelRatio || 2;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      await renderBlindboxCard(ctx, city, teaser, highlights, wxacodeBase64, (src) =>
        loadWeappImage(canvas, src)
      );
      setReady(true);
    } catch (e: any) {
      console.error('[BlindboxCard] 分享卡绘制失败:', e?.message || e);
    }
  };

  const drawH5 = async (isCancelled: () => boolean) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = W * 2;
      canvas.height = H * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(2, 2);
      await renderBlindboxCard(ctx, city, teaser, highlights, wxacodeBase64, (src) =>
        loadBrowserImage(src)
      );
      let url = '';
      try {
        url = canvas.toDataURL('image/png');
      } catch (secErr: any) {
        console.warn('[BlindboxCard] H5 导出受限，降级重绘无码版本:', secErr?.message || secErr);
        const fallbackCanvas = document.createElement('canvas');
        fallbackCanvas.width = W * 2;
        fallbackCanvas.height = H * 2;
        const fallbackCtx = fallbackCanvas.getContext('2d');
        if (fallbackCtx) {
          fallbackCtx.scale(2, 2);
          await renderBlindboxCard(fallbackCtx, city, teaser, highlights, '', (src) =>
            loadBrowserImage(src)
          );
          url = fallbackCanvas.toDataURL('image/png');
        }
      }
      if (!isCancelled() && url) {
        setH5DataUrl(url);
        setReady(true);
      }
    } catch (e: any) {
      console.error('[BlindboxCard] H5 分享卡绘制失败:', e?.message || e);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    if (isWeapp) {
      drawWeapp();
    } else {
      setH5DataUrl('');
      drawH5(() => cancelled);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, teaser, highlights, wxacodeBase64]);

  /** 保存到相册 / H5 导出 PNG；weapp 成功后尽力拉起图片分享 */
  const onSave = async () => {
    if (!isWeapp) {
      if (!h5DataUrl) {
        Taro.showToast({ title: '分享卡生成中', icon: 'none' });
        return;
      }
      downloadDataUrlPng(h5DataUrl, `${city || '旅行盲盒'}-分享卡.png`);
      Taro.showToast({ title: '已导出分享卡 PNG', icon: 'success' });
      return;
    }
    if (!canvasNodeRef.current) return;
    setSaving(true);
    try {
      const tempPath = await saveCanvasToAlbum({ canvasNode: canvasNodeRef.current });
      Taro.showToast({ title: '已保存到相册', icon: 'success' });
      try {
        const share = (Taro as any).showShareImageMenu;
        if (typeof share === 'function') await share.call(Taro, { path: tempPath });
      } catch (shareErr: any) {
        console.warn('[BlindboxCard] showShareImageMenu 不可用:', shareErr?.errMsg || shareErr?.message || shareErr);
      }
    } catch (e: any) {
      console.error('[BlindboxCard] 保存分享卡失败:', e?.message || e);
      // 权限被拒时 canvasExport 已完成「去设置」引导，不再重复提示
      if (e?.code !== 'PERMISSION_DENIED') {
        Taro.showToast({ title: '保存失败，请重试', icon: 'none' });
      }
    } finally {
      setSaving(false);
    }
  };

  const buttonLabel = !ready
    ? '分享卡生成中…'
    : isWeapp
      ? '保存到相册'
      : '保存分享卡 PNG';

  return (
    <View className={styles.overlay}>
      <View className={styles.panel}>
        <Text className={styles.panelTitle}>盲盒分享卡</Text>
        {isWeapp ? (
          /* canvas 2d 之后才是正常文档流的操作区（AGENTS 1.9：canvas 会压住 fixed/absolute 同级元素） */
          <Canvas
            type='2d'
            id='blindboxCard'
            className={styles.canvas}
            style={{ width: '320px', height: '427px' }}
          />
        ) : h5DataUrl ? (
          <Image
            src={h5DataUrl}
            mode='aspectFit'
            className={styles.h5PreviewImg}
            style={{ width: '280px', height: `${Math.round((280 * H) / W)}px` }}
          />
        ) : (
          <View className={styles.h5Generating}>
            <Text className={styles.h5GeneratingText}>正在绘制盲盒分享卡…</Text>
          </View>
        )}
        <View className={styles.actions}>
          <Button type='accent' size='lg' block loading={saving} onClick={onSave}>
            {buttonLabel}
          </Button>
          <View style={{ height: 20 }} />
          <Button type='secondary' size='lg' block onClick={onClose}>
            关闭
          </Button>
        </View>
      </View>
    </View>
  );
};

export default BlindboxCard;
