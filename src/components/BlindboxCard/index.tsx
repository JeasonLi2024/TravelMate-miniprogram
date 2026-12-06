import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Canvas } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Button from '@/components/Button';
import { saveCanvasToAlbum } from '@/utils/canvasExport';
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

/** 按 maxWidth 换行，超出 maxLines 截断补省略号 */
function wrapText(ctx: any, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = String(text).split('');
  const lines: string[] = [];
  let line = '';
  for (const ch of chars) {
    if (line && ctx.measureText(line + ch).width > maxWidth) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    } else {
      line += ch;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return lines;
}

function roundRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const BlindboxCard: React.FC<Props> = ({ city, teaser, highlights, wxacodeBase64 = '', onClose }) => {
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(!isWeapp);
  const canvasNodeRef = useRef<any>(null);

  const loadImage = (canvas: any, src: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  /** 查询 canvas 节点：Taro 组件在页面模板内平铺渲染，页面级查询可直接命中（同 poster 页） */
  const queryCanvasNode = (): Promise<any> =>
    new Promise((resolve) => {
      Taro.createSelectorQuery()
        .select(`#${CANVAS_ID}`)
        .fields({ node: true, size: true })
        .exec((res: any) => {
          resolve(res && res[0] && res[0].node ? res[0].node : null);
        });
    });

  const draw = async () => {
    try {
      const canvas = await queryCanvasNode();
      if (!canvas) return;
      canvasNodeRef.current = canvas;
      const dpr = Taro.getWindowInfo().pixelRatio || 2;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      // 羊皮纸底 + 双线装饰边框
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = COLORS.accent;
      ctx.lineWidth = 3;
      roundRect(ctx, 28, 28, W - 56, H - 56, 24);
      ctx.stroke();
      ctx.lineWidth = 1;
      roundRect(ctx, 40, 40, W - 80, H - 80, 18);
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
      const teaserLines = wrapText(ctx, teaser || '', W - 200, 3);
      teaserLines.forEach((l, i) => {
        ctx.fillText(l, W / 2, 396 + i * 48);
      });

      // 三亮点（金色圆点分隔，逐行绘制）
      ctx.textAlign = 'left';
      ctx.font = '28px "PingFang SC", sans-serif';
      let hy = 596;
      (highlights || []).slice(0, 3).forEach((h) => {
        const lines = wrapText(ctx, h, 420, 2);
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
          const img = await loadImage(canvas, `data:image/png;base64,${wxacodeBase64}`);
          ctx.fillStyle = COLORS.white;
          roundRect(ctx, 524, 748, 180, 208, 12);
          ctx.fill();
          ctx.drawImage(img, 554, 768, 120, 120);
          ctx.fillStyle = COLORS.sub;
          ctx.font = '20px "PingFang SC", sans-serif';
          ctx.fillText('扫码再抽一个', 614, 928);
        } catch (qrErr: any) {
          console.warn('[BlindboxCard] 小程序码绘制失败，降级为无码版本:', qrErr?.message || qrErr);
        }
      }

      setReady(true);
    } catch (e: any) {
      console.error('[BlindboxCard] 分享卡绘制失败:', e?.message || e);
    }
  };

  useEffect(() => {
    if (isWeapp) draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, teaser, highlights, wxacodeBase64]);

  /** 保存到相册；成功后尽力拉起图片分享（showShareImageMenu 需较高基础库，失败静默） */
  const onSave = async () => {
    if (!isWeapp) {
      Taro.showToast({ title: '请在微信小程序端保存分享卡', icon: 'none' });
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
        ) : (
          /* H5 降级：DOM 近似预览，保存走提示 */
          <View className={styles.h5Card}>
            <Text className={styles.h5Label}>旅 行 盲 盒</Text>
            <Text className={styles.h5City}>{city}</Text>
            <Text className={styles.h5Teaser}>{teaser}</Text>
            <View className={styles.h5Highlights}>
              {(highlights || []).slice(0, 3).map((h, i) => (
                <Text key={i} className={styles.h5Highlight}>
                  · {h}
                </Text>
              ))}
            </View>
            <Text className={styles.h5Foot}>— 出行搭子 · 旅行盲盒 —</Text>
          </View>
        )}
        <View className={styles.actions}>
          <Button type='accent' size='lg' block loading={saving} onClick={onSave}>
            {ready ? '保存到相册' : '分享卡生成中…'}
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
