// ============================================
// 打卡弱网断点续传队列（持久化到本地）
// 离线 / 提交失败的打卡先存本地，网络恢复后由 flushUploadQueue 自动续传
// ============================================
import Taro from '@tarojs/taro';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { checkinApi } from '@/services/api';

const isWeapp = process.env.TARO_ENV === 'weapp';

/** 失败达到该次数后标记 failed：不再自动续传，等待用户「重试 / 丢弃」 */
export const UPLOAD_MAX_RETRY = 5;
/** 照片上传并发上限 */
const PHOTO_CONCURRENCY = 3;

/** 待提交的打卡 */
export interface PendingCheckin {
  /** 预分配的打卡 ID（ck_ 前缀）；服务端用它作文档 _id，重试幂等 */
  localId: string;
  tripId: string;
  itineraryId?: string;
  poiName: string;
  lat: number;
  lng: number;
  freeCheckin: boolean;
  note?: string;
  /** 尚未上传的本地持久路径（saveFile 后的路径，小程序进程被杀后仍可用） */
  photos: string[];
  /** 已上传到云存储的 fileID（续传进度） */
  uploaded: string[];
  /** 已失败次数 */
  retry: number;
  status: 'pending' | 'failed';
  createdAt: string;
}

interface UploadQueueState {
  queue: PendingCheckin[];
  /** 正在续传（内存态，不持久化） */
  flushing: boolean;
  enqueue: (item: Omit<PendingCheckin, 'retry' | 'status' | 'createdAt'>) => void;
  removeItem: (localId: string) => void;
  patchItem: (localId: string, patch: Partial<PendingCheckin>) => void;
  /** 「重试」：failed 项复位为 pending 并清零计数 */
  retryFailed: () => void;
  /** 「丢弃」：清空队列 */
  clear: () => void;
  setFlushing: (flushing: boolean) => void;
}

export const useUploadQueueStore = create<UploadQueueState>()(
  persist(
    (set) => ({
      queue: [],
      flushing: false,

      enqueue: (item) =>
        set((state) => ({
          queue: [
            ...state.queue.filter((it) => it.localId !== item.localId),
            { ...item, retry: 0, status: 'pending', createdAt: new Date().toISOString() }
          ]
        })),

      removeItem: (localId) =>
        set((state) => ({ queue: state.queue.filter((it) => it.localId !== localId) })),

      patchItem: (localId, patch) =>
        set((state) => ({
          queue: state.queue.map((it) => (it.localId === localId ? { ...it, ...patch } : it))
        })),

      retryFailed: () =>
        set((state) => ({
          queue: state.queue.map(
            (it): PendingCheckin => (it.status === 'failed' ? { ...it, status: 'pending', retry: 0 } : it)
          )
        })),

      clear: () => set({ queue: [] }),
      setFlushing: (flushing) => set({ flushing })
    }),
    {
      name: 'travelbuddy_upload_queue',
      storage: createJSONStorage(() => ({
        getItem: (name: string) => {
          try {
            return Taro.getStorageSync(name) || null;
          } catch {
            return null;
          }
        },
        setItem: (name: string, value: string) => {
          try {
            Taro.setStorageSync(name, value);
          } catch {
            /* ignore */
          }
        },
        removeItem: (name: string) => {
          try {
            Taro.removeStorageSync(name);
          } catch {
            /* ignore */
          }
        }
      })),
      partialize: (state) => ({ queue: state.queue })
    }
  )
);

// --------------------------------------------
// 错误判定
// --------------------------------------------

/** 汇总错误对象上的 message / errMsg 文本 */
const errorText = (e: unknown): string => {
  const err = e as { message?: unknown; errMsg?: unknown } | null;
  return [err?.message, err?.errMsg]
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
};

/**
 * 是否为服务端的业务拒绝（重试也不会成功，不应进队列）。
 * services/cloud.ts 在云函数返回 code !== 0 时抛出「只有 message」的 Error；
 * 而断网、超时等传输层失败来自微信 SDK，错误对象带 errMsg / errCode。
 */
export function isBusinessRejection(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const err = e as Error & { errMsg?: unknown; errCode?: unknown };
  return typeof err.errMsg !== 'string' && typeof err.errCode !== 'number';
}

/** 服务端已有这条打卡：同行程项重复，或重试时预分配的 _id 冲突 */
const DUPLICATE_HINTS = ['已打过卡', 'duplicate key', 'resourceconflict', 'already exist'];
export function isDuplicateCheckinError(e: unknown): boolean {
  const text = errorText(e).toLowerCase();
  return DUPLICATE_HINTS.some((h) => text.includes(h));
}

// --------------------------------------------
// 云开发相关的小工具（仅 weapp 调用）
// --------------------------------------------

/** 与云函数 checkins.allocId 同格式的本地取号（离线时使用） */
export const genLocalCheckinId = (): string =>
  `ck_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** 预分配打卡 ID；allocId 不可用（如离线）时退回本地生成 */
export async function allocCheckinId(): Promise<string> {
  try {
    const res = await checkinApi.allocId();
    if (res && res.checkinId) return res.checkinId;
  } catch (e) {
    console.error('[uploadQueue] allocId 失败，改用本地生成 ID:', e);
  }
  return genLocalCheckinId();
}

/** 是否完全无网络（getNetworkType 失败时按有网处理，交给实际请求判定） */
export async function isNetworkOffline(): Promise<boolean> {
  try {
    const res = await Taro.getNetworkType();
    return res.networkType === 'none';
  } catch (e) {
    console.error('[uploadQueue] 获取网络类型失败:', e);
    return false;
  }
}

/** 临时文件转为本地持久路径（临时路径在小程序进程被杀后失效） */
function persistPhoto(tempFilePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    Taro.getFileSystemManager().saveFile({
      tempFilePath,
      success: (res) => resolve(res.savedFilePath),
      fail: reject
    });
  });
}

/** 批量转为持久路径，逐张尽力而为；返回成功的持久路径 */
export async function persistPhotos(tempPaths: string[]): Promise<string[]> {
  const saved: string[] = [];
  for (const p of tempPaths) {
    try {
      saved.push(await persistPhoto(p));
    } catch (e) {
      console.error('[uploadQueue] 照片转持久路径失败:', e);
    }
  }
  return saved;
}

/** 压缩后上传一张照片到云存储（在线提交与续传共用）；压缩失败时改传原图 */
export async function uploadCheckinPhoto(cloudPath: string, localPath: string): Promise<string> {
  let filePath = localPath;
  try {
    filePath = (await Taro.compressImage({ src: localPath, quality: 80 })).tempFilePath;
  } catch (e) {
    console.error('[uploadQueue] 照片压缩失败，改传原图:', e);
  }
  const res = await Taro.cloud.uploadFile({ cloudPath, filePath });
  return res.fileID;
}

/** fileID 换临时链接（仅用于展示）；失败返回空数组，Image 可直接渲染 cloud:// fileID */
export async function fetchPhotoTempUrls(fileIDs: string[]): Promise<string[]> {
  if (fileIDs.length === 0) return [];
  try {
    const res = await Taro.cloud.getTempFileURL({ fileList: fileIDs });
    return (res.fileList || []).map((f) => f.tempFileURL || '');
  } catch (e) {
    console.error('[uploadQueue] 获取临时链接失败:', e);
    return [];
  }
}

/** 服务端 createCheckin 已支持、api.ts 入参类型暂未声明的字段：预分配 ID / 展示用临时链接 */
type CreateCheckinPayload = Parameters<typeof checkinApi.createCheckin>[0] & {
  checkinId?: string;
  photoUrls?: string[];
};

/** 提交打卡（在线提交与续传共用）；返回服务端响应（内容安全契约 T5.6：可能带 photoReview.rejected） */
export async function submitCheckin(payload: CreateCheckinPayload) {
  return checkinApi.createCheckin(payload);
}

/** createCheckin 成功后统计未过审照片数（photoReview.rejected）；publish 页与本模块共用 */
export function rejectedPhotoCount(created: unknown): number {
  const review = (created as { photoReview?: unknown } | null | undefined)?.photoReview;
  if (!review || typeof review !== 'object') return 0;
  const rejected = (review as { rejected?: unknown }).rejected;
  return Array.isArray(rejected) ? rejected.length : 0;
}

/** 异步送审（mediaCheckAsync）受理中：照片处于「审核中」时提交仍成功，提示用户通过后展示 */
export function isPendingReview(created: unknown): boolean {
  return ((created as { photoReview?: unknown } | null | undefined)?.photoReview === 'pending');
}

/** 删除已不需要的本地持久文件（尽力而为，失败只记日志） */
function removeLocalFiles(paths: string[]): void {
  if (!isWeapp || paths.length === 0) return;
  try {
    const fs = Taro.getFileSystemManager();
    paths.forEach((filePath) => {
      fs.removeSavedFile({
        filePath,
        fail: (err) => console.error('[uploadQueue] 删除本地文件失败:', err)
      });
    });
  } catch (e) {
    console.error('[uploadQueue] 删除本地文件失败:', e);
  }
}

/** 「丢弃」：清空队列并删除其本地照片 */
export function discardUploadQueue(): void {
  const { queue, clear } = useUploadQueueStore.getState();
  queue.forEach((it) => removeLocalFiles(it.photos));
  clear();
}

// --------------------------------------------
// 续传
// --------------------------------------------

/** 最多 limit 个并发执行任务；返回每项结果（顺序与入参一致），失败项为 null */
async function runLimited<T>(tasks: (() => Promise<T>)[], limit: number): Promise<(T | null)[]> {
  const results: (T | null)[] = tasks.map(() => null);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const idx = next;
      next += 1;
      try {
        results[idx] = await tasks[idx]();
      } catch (e) {
        console.error('[uploadQueue] 照片上传失败:', e);
        results[idx] = null;
      }
    }
  };
  await Promise.all(tasks.slice(0, limit).map(() => worker()));
  return results;
}

/** 处理一条待提交项：续传照片 → 提交 → 成功移除；失败计数，重复则视为已提交 */
async function flushItem(item: PendingCheckin): Promise<void> {
  const store = useUploadQueueStore;
  const { patchItem, removeItem } = store.getState();
  const localPaths = [...item.photos];
  const uploaded = [...item.uploaded];
  try {
    if (localPaths.length > 0) {
      const results = await runLimited(
        localPaths.map((path, idx) => () =>
          uploadCheckinPhoto(
            `photos/${item.tripId}/${item.localId}/${Date.now()}_${idx}.jpg`,
            path
          )
        ),
        PHOTO_CONCURRENCY
      );
      const failedPaths: string[] = [];
      results.forEach((fileID, idx) => {
        if (fileID) uploaded.push(fileID);
        else failedPaths.push(localPaths[idx]);
      });
      // 已上传的先落盘（断点续传进度），失败的照片留待下次
      if (failedPaths.length < localPaths.length) {
        patchItem(item.localId, { uploaded, photos: failedPaths });
      }
      if (failedPaths.length > 0) throw new Error(`照片上传未完成：${failedPaths.length} 张`);
    }
    const created = await submitCheckin({
      tripId: item.tripId,
      itineraryId: item.itineraryId,
      poiName: item.poiName,
      lat: item.lat,
      lng: item.lng,
      freeCheckin: item.freeCheckin,
      photos: uploaded,
      photoUrls: await fetchPhotoTempUrls(uploaded),
      note: item.note,
      checkinId: item.localId
    });
    removeItem(item.localId);
    removeLocalFiles(localPaths);
    // 内容安全（T5.6）：续传提交成功后同样提示未过审照片数，与 publish 页直接提交一致
    const rejectedCount = rejectedPhotoCount(created);
    if (rejectedCount > 0) {
      Taro.showToast({ title: `${rejectedCount} 张照片未通过审核`, icon: 'none' });
    }
  } catch (e) {
    // 服务端已有这条打卡（同行程项重复 / 重试时 _id 冲突）：视为已提交
    if (isDuplicateCheckinError(e)) {
      removeItem(item.localId);
      removeLocalFiles(localPaths);
      return;
    }
    console.error('[uploadQueue] 续传失败:', e);
    const retry = item.retry + 1;
    patchItem(item.localId, { retry, status: retry >= UPLOAD_MAX_RETRY ? 'failed' : 'pending' });
  }
}

let flushing = false; // 模块级标志：app show / 网络恢复 / 时间轴 didShow 可能同时触发，只跑一个

/**
 * 续传队列（仅 weapp，H5 直接返回）。
 * 只处理 pending 项；failed 项等用户点「重试」后再续传。
 * 离线时跳过且不计失败次数，等网络恢复再续传。
 */
export async function flushUploadQueue(): Promise<void> {
  if (!isWeapp || flushing) return;
  const store = useUploadQueueStore;
  if (!store.getState().queue.some((it) => it.status === 'pending')) return;
  flushing = true;
  store.getState().setFlushing(true);
  try {
    if (await isNetworkOffline()) return;
    // 逐条处理 pending 项；期间新入队的项也会被本轮带走
    const handled = new Set<string>();
    for (;;) {
      const item = store
        .getState()
        .queue.find((it) => it.status === 'pending' && !handled.has(it.localId));
      if (!item) break;
      handled.add(item.localId);
      await flushItem(item);
    }
  } catch (e) {
    console.error('[uploadQueue] 续传异常:', e);
  } finally {
    flushing = false;
    store.getState().setFlushing(false);
  }
}
