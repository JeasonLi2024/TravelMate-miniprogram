import React, { useEffect, useState } from 'react';
import { View, Text, Textarea, Input } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import PhotoGrid from '@/components/PhotoGrid';
import { checkinApi } from '@/services/api';
import {
  useUploadQueueStore,
  allocCheckinId,
  fetchPhotoTempUrls,
  genLocalCheckinId,
  isBusinessRejection,
  isNetworkOffline,
  isPendingReview,
  persistPhotos,
  rejectedPhotoCount,
  uploadCheckinPhoto
} from '@/stores/uploadQueue';
import { haversineDistance } from '@/utils/geo';
import { CHECKIN_RADIUS_M, MAX_CHECKIN_PHOTOS } from '@/utils/constants';
import styles from './publish.module.scss';

const PublishPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const itineraryId = router.params.itineraryId || '';
  const poiNameParam = decodeURIComponent(router.params.poiName || '');
  const latParam = parseFloat(router.params.lat || '');
  const lngParam = parseFloat(router.params.lng || '');

  const hasCoordinate = !isNaN(latParam) && !isNaN(lngParam);

  const [poiName, setPoiName] = useState(poiNameParam);
  const [locationState, setLocationState] = useState<'checking' | 'at' | 'far' | 'free'>(
    hasCoordinate ? 'checking' : 'free'
  );
  const [distance, setDistance] = useState<number | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [failedPhotos, setFailedPhotos] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!hasCoordinate) {
      setLocationState('free');
      return;
    }
    Taro.getLocation({
      type: 'wgs84',
      success: (res) => {
        const dist = haversineDistance(res.latitude, res.longitude, latParam, lngParam);
        setDistance(Math.round(dist));
        setLocationState(dist <= CHECKIN_RADIUS_M ? 'at' : 'far');
      },
      fail: () => {
        setLocationState('far');
        setDistance(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choosePhoto = async () => {
    try {
      const remain = MAX_CHECKIN_PHOTOS - photos.length;
      if (remain <= 0) {
        Taro.showToast({ title: `最多 ${MAX_CHECKIN_PHOTOS} 张`, icon: 'none' });
        return;
      }
      const res = await Taro.chooseMedia({
        count: remain,
        mediaType: ['image'],
        sourceType: ['album', 'camera']
      });
      const paths = res.tempFiles.map((f) => f.tempFilePath);
      setPhotos((prev) => [...prev, ...paths].slice(0, MAX_CHECKIN_PHOTOS));
    } catch {
      /* 用户取消 */
    }
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    setFailedPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  /** weapp：压缩上传 → 云存储 fileID，并换临时链接用于展示；失败的照片返回其本地路径 */
  const uploadPhotosWeapp = async (
    checkinId: string
  ): Promise<{ fileIDs: string[]; failedPaths: string[]; urls: string[] }> => {
    const fileIDs: string[] = [];
    const failedPaths: string[] = [];
    for (let i = 0; i < photos.length; i++) {
      try {
        fileIDs.push(
          await uploadCheckinPhoto(`photos/${tripId}/${checkinId}/${Date.now()}_${i}.jpg`, photos[i])
        );
      } catch (err) {
        console.error('[publish] 照片上传失败:', err);
        failedPaths.push(photos[i]);
      }
    }
    setFailedPhotos(failedPaths);
    return { fileIDs, failedPaths, urls: await fetchPhotoTempUrls(fileIDs) };
  };

  const onSubmit = async () => {
    if (!poiName.trim()) {
      Taro.showToast({ title: '写个打卡地点', icon: 'none' });
      return;
    }
    if (photos.length === 0) {
      Taro.showToast({ title: '至少选一张照片', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      const checkin = {
        tripId,
        itineraryId: itineraryId || undefined,
        poiName: poiName.trim(),
        lat: hasCoordinate ? latParam : 0,
        lng: hasCoordinate ? lngParam : 0,
        freeCheckin: !hasCoordinate,
        note: note.trim() || undefined
      };
      // 内容安全（T5.6）：有未过审照片时改提示「N 张照片未通过审核」（打卡已创建，照常返回）；
      // 异步送审下照片先入「审核中」，通过后由动态流自动展示
      const succeed = (rejectedCount = 0, reviewPending = false) => {
        Taro.showToast({
          title: rejectedCount > 0
            ? `${rejectedCount} 张照片未通过审核`
            : reviewPending
              ? '打卡成功，照片审核中'
              : '打卡成功',
          icon: rejectedCount > 0 ? 'none' : 'success'
        });
        setTimeout(() => Taro.navigateBack(), 700);
      };
      if (process.env.TARO_ENV === 'weapp') {
        const offline = await isNetworkOffline();
        // 离线时 allocId 同样会失败：直接本地取号（与云函数同格式）
        const checkinId = offline ? genLocalCheckinId() : await allocCheckinId();
        let uploaded: string[] = [];
        // 尚未上传的照片
        let failedPaths = photos;
        if (!offline) {
          const res = await uploadPhotosWeapp(checkinId);
          uploaded = res.fileIDs;
          failedPaths = res.failedPaths;
          if (failedPaths.length === 0) {
            try {
              const created = await checkinApi.createCheckin({
                ...checkin,
                photos: uploaded,
                photoUrls: res.urls,
                checkinId
              } as Parameters<typeof checkinApi.createCheckin>[0]);
              succeed(rejectedPhotoCount(created), isPendingReview(created));
              return;
            } catch (e) {
              // 业务拒绝（如该行程项已打过卡）：保持原行为，留在页面提示
              if (isBusinessRejection(e)) throw e;
              console.error('[publish] 提交失败，转入待上传队列:', e);
            }
          }
        }
        // 任何照片上传失败 / 非业务错误：不丢这条打卡，未上传的临时照片先转持久路径再入队
        const savedPaths = await persistPhotos(failedPaths);
        if (uploaded.length + savedPaths.length === 0) {
          // 既没传上去、本地也存不下：留在页面让用户重试
          Taro.showToast({ title: '照片上传失败，请重试', icon: 'none' });
          return;
        }
        useUploadQueueStore
          .getState()
          .enqueue({ ...checkin, localId: checkinId, photos: savedPaths, uploaded });
        Taro.showToast({ title: '已保存到待上传，网络恢复后自动提交', icon: 'none' });
        setTimeout(() => Taro.navigateBack(), 700);
        return;
      }
      // H5：mock 直接登记本地路径
      const created = await checkinApi.createCheckin({ ...checkin, photos });
      succeed(rejectedPhotoCount(created), isPendingReview(created));
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '打卡失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className={styles.page}>
      {/* 位置校验状态条 */}
      {locationState === 'checking' && (
        <View className={`${styles.statusBar} ${styles.statusChecking}`}>
          <Icon name='pin' size={24} color='#8B857A' />
          <Text className={styles.statusText}>正在确认你的位置…</Text>
        </View>
      )}
      {locationState === 'at' && (
        <View className={`${styles.statusBar} ${styles.statusAt}`}>
          <Icon name='check' size={24} color='#4A7B5C' />
          <Text className={styles.statusText}>
            已在打卡点{distance !== null ? ` · 距离约 ${distance}m` : ''}
          </Text>
        </View>
      )}
      {locationState === 'far' && (
        <View className={`${styles.statusBar} ${styles.statusFar}`}>
          <Icon name='pin' size={24} color='#C25B4E' />
          <Text className={styles.statusText}>
            {distance !== null
              ? `距离打卡点约 ${distance}m，超出 ${CHECKIN_RADIUS_M}m 半径 · 记自由打卡`
              : '无法获取定位 · 记自由打卡'}
          </Text>
        </View>
      )}
      {locationState === 'free' && (
        <View className={`${styles.statusBar} ${styles.statusFree}`}>
          <Icon name='edit' size={24} color='#C25B4E' />
          <Text className={styles.statusText}>自由打卡 · 按名称记录</Text>
        </View>
      )}

      {/* 地点（自由打卡：输入地点名称；行程项打卡：展示传入地点） */}
      <View className={styles.section}>
        <Text className={styles.label}>
          {locationState === 'free' ? '输入地点名称' : '打卡地点'}
        </Text>
        {locationState === 'free' ? (
          <Input
            className={styles.poiInput}
            placeholder='无名的小店'
            placeholderClass={styles.placeholder}
            value={poiName}
            onInput={(e) => setPoiName(e.detail.value)}
          />
        ) : (
          <View className={styles.poiDisplay}>
            <Text className={styles.poiText}>{poiName || '自定义地点'}</Text>
            {!itineraryId && (
              <Text className={styles.freeBadge}>自由</Text>
            )}
          </View>
        )}
      </View>

      {/* 照片 */}
      <View className={styles.section}>
        <View className={styles.labelRow}>
          <Text className={styles.label}>照片</Text>
          <Text className={styles.counter}>
            {photos.length}/{MAX_CHECKIN_PHOTOS}
          </Text>
        </View>
        <PhotoGrid photos={photos} onRemove={removePhoto} />
        {photos.length < MAX_CHECKIN_PHOTOS && (
          <View className={styles.addPhoto} onClick={choosePhoto}>
            <Icon name='plus' size={40} color='#B0A89A' />
            <Text className={styles.addPhotoText}>添加照片</Text>
          </View>
        )}
        {failedPhotos.length > 0 && (
          <Text className={styles.failedHint}>
            {failedPhotos.length} 张照片暂未上传成功，可重试提交
          </Text>
        )}
      </View>

      {/* 备注 */}
      <View className={styles.section}>
        <Text className={styles.label}>备注</Text>
        <View className={styles.noteWrap}>
          <Textarea
            className={styles.noteInput}
            placeholder='此刻的心情 / 小贴士（选填）'
            placeholderClass={styles.placeholder}
            value={note}
            maxlength={100}
            onInput={(e) => setNote(e.detail.value)}
          />
        </View>
      </View>

      <View className={styles.footer}>
        <Button
          type='primary'
          size='lg'
          block
          loading={submitting}
          disabled={photos.length === 0}
          onClick={onSubmit}
        >
          完成打卡
        </Button>
      </View>
    </View>
  );
};

export default PublishPage;
