// ============================================
// 画布导出与保存相册（从 poster 页抽取复用；R5-M2 盲盒分享卡共用）
// 遵循 AGENTS 1.8：授权被拒时弹窗引导去设置页开启，不静默失败
// ============================================
import Taro from '@tarojs/taro';

export type CanvasSaveErrorCode = 'NO_CANVAS' | 'EXPORT_FAILED' | 'PERMISSION_DENIED' | 'SAVE_FAILED';

/** 可识别的保存失败错误（code 供调用方区分：权限引导已在内部完成后不再重复提示） */
export class CanvasSaveError extends Error {
  code: CanvasSaveErrorCode;

  constructor(code: CanvasSaveErrorCode, message: string) {
    super(message);
    this.name = 'CanvasSaveError';
    this.code = code;
  }
}

export interface SaveCanvasOptions {
  /** 旧版 canvas 的 id（type='2d' 用 canvasNode，二选一） */
  canvasId?: string;
  /** type='2d' 的 canvas 节点（selectorQuery().fields({ node: true }) 获取） */
  canvasNode?: any;
  /** 导出图片格式，默认 png */
  fileType?: 'jpg' | 'png';
  /** jpg 质量 0-1 */
  quality?: number;
}

/** 查询 type='2d' canvas 节点（Taro 组件在页面模板内平铺渲染，页面级查询可直接命中，同 BlindboxCard/poster 页） */
export function queryCanvas2dNode(selector: string): Promise<any> {
  return new Promise((resolve) => {
    Taro.createSelectorQuery()
      .select(selector)
      .fields({ node: true, size: true })
      .exec((res: any) => {
        resolve(res && res[0] && res[0].node ? res[0].node : null);
      });
  });
}

/** 按 maxWidth 换行，超出 maxLines 截断补省略号（长图 / 分享卡共用） */
export function wrapCanvasText(ctx: any, text: string, maxWidth: number, maxLines: number): string[] {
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

/** 圆角矩形路径（只构建路径，填充 / 描边由调用方决定） */
export function roundRectPath(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * 画布导出图片并保存到相册。
 * 成功返回临时图片路径（可继续交给 Taro.showShareImageMenu 分享）；
 * 失败抛 CanvasSaveError（PERMISSION_DENIED 时内部已完成弹窗引导 + openSetting）。
 */
export async function saveCanvasToAlbum(opts: SaveCanvasOptions): Promise<string> {
  const { canvasId, canvasNode, fileType, quality } = opts;
  if (!canvasNode && !canvasId) {
    throw new CanvasSaveError('NO_CANVAS', '缺少 canvas 节点或 id');
  }

  let tempFilePath = '';
  try {
    const res = canvasNode
      ? await Taro.canvasToTempFilePath({ canvas: canvasNode, fileType, quality })
      : await Taro.canvasToTempFilePath({ canvasId: canvasId as string, fileType, quality });
    tempFilePath = res.tempFilePath;
  } catch (e: any) {
    console.error('[canvasExport] 导出图片失败:', e?.errMsg || e?.message || e);
    throw new CanvasSaveError('EXPORT_FAILED', '导出图片失败');
  }

  try {
    await Taro.saveImageToPhotosAlbum({ filePath: tempFilePath });
    return tempFilePath;
  } catch (e: any) {
    const msg = String(e?.errMsg || e?.message || '');
    console.error('[canvasExport] 保存到相册失败:', msg);
    if (/auth|deny|denied/i.test(msg)) {
      // 授权弹窗只在首次出现，被拒后只能引导去设置页开启（AGENTS 1.8）
      try {
        const setting = await Taro.getSetting();
        if (setting.authSetting && setting.authSetting['scope.writePhotosAlbum'] === false) {
          const confirm = await Taro.showModal({
            title: '需要相册权限',
            content: '请在设置中开启「保存到相册」权限后重试',
            confirmText: '去设置',
            cancelText: '暂不'
          });
          if (confirm.confirm) await Taro.openSetting();
        }
      } catch (guideErr: any) {
        console.error('[canvasExport] 权限引导失败:', guideErr?.message || guideErr);
      }
      throw new CanvasSaveError('PERMISSION_DENIED', '相册权限未开启');
    }
    throw new CanvasSaveError('SAVE_FAILED', '保存失败，请重试');
  }
}

/** H5 端：触发浏览器下载 dataURL PNG，受限时降级新窗口打开，失败静默打日志 */
export function downloadDataUrlPng(dataUrl: string, filename: string): void {
  if (typeof document === 'undefined' || !dataUrl) return;
  const safeName = filename.endsWith('.png') ? filename : `${filename}.png`;
  try {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = safeName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (e: any) {
    console.error('[canvasExport] H5 下载触发失败，尝试新窗口打开:', e?.message || e);
    try {
      if (typeof window !== 'undefined') window.open(dataUrl, '_blank');
    } catch (openErr: any) {
      console.error('[canvasExport] H5 打开图片失败:', openErr?.message || openErr);
    }
  }
}

/** H5 端：将离屏 HTMLCanvasElement 导出为 PNG dataURL 并触发下载 */
export function exportHtmlCanvasPng(canvas: HTMLCanvasElement, filename: string): string {
  const dataUrl = canvas.toDataURL('image/png');
  downloadDataUrlPng(dataUrl, filename);
  return dataUrl;
}

/** H5 端：匿名跨域加载图片（带超时 reject，避免卡死或污染画布） */
export function loadBrowserImage(src: string, timeoutMs = 4000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('图片地址为空'));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('图片加载超时'));
    }, timeoutMs);
    img.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('图片加载失败'));
    };
    img.src = src;
  });
}
