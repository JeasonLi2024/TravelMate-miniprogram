import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Input, Textarea, Picker } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import dayjs from 'dayjs';
import Button from '@/components/Button';
import Empty from '@/components/Empty';
import Icon, { type IconName } from '@/components/Icon';
import Tag from '@/components/Tag';
import PhotoGrid from '@/components/PhotoGrid';
import { tripApi, bookingApi } from '@/services/api';
import { ocrBookingFromImage } from '@/services/cloudai';
import { uploadCheckinPhoto } from '@/stores/uploadQueue';
import { useUserStore } from '@/stores/user';
import type { Booking, BookingKind, BookingVisibility, Trip } from '@/types';
import styles from './index.module.scss';

const isWeapp = process.env.TARO_ENV === 'weapp';

const MAX_BOOKING_PHOTOS = 9;
const NOTE_MAX_LEN = 200;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const KIND_META: { value: BookingKind; label: string; icon: IconName }[] = [
  { value: 'hotel', label: '住宿', icon: 'hotel' },
  { value: 'transport', label: '交通', icon: 'train' },
  { value: 'ticket', label: '门票', icon: 'ticket' }
];

const VISIBILITY_OPTIONS: { value: BookingVisibility; label: string; icon: IconName }[] = [
  { value: 'all', label: '对成员可见', icon: 'users' },
  { value: 'self', label: '仅自己', icon: 'id' }
];

/** 日期分组头：今天 / 明天 / M月D日 周X */
function dayLabel(day: string): string {
  const today = dayjs().format('YYYY-MM-DD');
  if (day === today) return '今天';
  if (day === dayjs().add(1, 'day').format('YYYY-MM-DD')) return '明天';
  const d = dayjs(day);
  return `${d.format('M月D日')} ${WEEKDAYS[d.day()]}`;
}

/** 截图识别预填结果（cloudai.ocrBookingFromImage 返回；字段均可缺省，需用户确认后保存） */
interface OcrBookingDraft {
  kind?: BookingKind;
  title?: string;
  startAt?: string;
  endAt?: string;
  confirmCode?: string;
  address?: string;
}

/** 任意时间串 → { date, time }（统一 'YYYY-MM-DD HH:mm'）；无法解析返回 null */
function parseDateTime(raw?: string): { date: string; time: string } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const d = dayjs(s);
  if (!d.isValid()) return null;
  return { date: d.format('YYYY-MM-DD'), time: d.format('HH:mm') };
}

const BookingsPage: React.FC = () => {
  const router = useRouter();
  const tripId = router.params.tripId || '';
  const user = useUserStore((s) => s.user);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);

  // 新增预订抽屉表单
  const [sheetOpen, setSheetOpen] = useState(false);
  const [kind, setKind] = useState<BookingKind>('hotel');
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [startTime, setStartTime] = useState('12:00');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('12:00');
  const [confirmCode, setConfirmCode] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [visibility, setVisibility] = useState<BookingVisibility>('all');
  const [photos, setPhotos] = useState<string[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = async (silent = false) => {
    try {
      const [t, list] = await Promise.all([
        tripApi.getTrip(tripId),
        bookingApi.listBookings(tripId)
      ]);
      setTrip(t);
      setBookings(list);
    } catch (e: any) {
      console.error('[bookings] 加载失败:', e?.message || e);
      if (!silent) Taro.showToast({ title: e?.message || '加载失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tripId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  useDidShow(() => {
    if (!loading && tripId) load(true);
  });

  /** 按开始日期分组（服务端已按 startAt 升序返回，这里只做稳健分组） */
  const groups = useMemo(() => {
    const sorted = [...bookings].sort((a, b) => a.startAt.localeCompare(b.startAt));
    const map = new Map<string, Booking[]>();
    sorted.forEach((b) => {
      const day = String(b.startAt || '').slice(0, 10);
      const arr = map.get(day) || [];
      arr.push(b);
      map.set(day, arr);
    });
    return [...map.entries()].map(([day, items]) => ({ day, items }));
  }, [bookings]);

  const openSheet = () => {
    setKind('hotel');
    setTitle('');
    setStartDate(dayjs().format('YYYY-MM-DD'));
    setStartTime('12:00');
    setEndDate('');
    setEndTime('12:00');
    setConfirmCode('');
    setAddress('');
    setNote('');
    setVisibility('all');
    setPhotos([]);
    setSheetOpen(true);
  };

  /** 选照片（≤9 张，与打卡一致走 chooseMedia） */
  const choosePhoto = async () => {
    try {
      const remain = MAX_BOOKING_PHOTOS - photos.length;
      if (remain <= 0) {
        Taro.showToast({ title: `最多 ${MAX_BOOKING_PHOTOS} 张`, icon: 'none' });
        return;
      }
      const res = await Taro.chooseMedia({
        count: remain,
        mediaType: ['image'],
        sourceType: ['album', 'camera']
      });
      const paths = res.tempFiles.map((f) => f.tempFilePath);
      setPhotos((prev) => [...prev, ...paths].slice(0, MAX_BOOKING_PHOTOS));
    } catch {
      /* 用户取消 */
    }
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  /** 截图识别预填：选 1 张订单截图 → OCR 抽取字段回填表单，用户确认后保存（R5 §6.2） */
  const runOcr = async () => {
    if (!isWeapp) {
      // 端侧多模态仅微信端可用（cloudai 走 wx.cloud.extend.AI）
      Taro.showToast({ title: '截图识别仅在微信端可用', icon: 'none' });
      return;
    }
    try {
      const res = await Taro.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera']
      });
      const temp = res.tempFiles?.[0]?.tempFilePath;
      if (!temp) return;
      setOcrLoading(true);
      const draft = (await ocrBookingFromImage(temp)) as OcrBookingDraft;
      if (draft.kind && KIND_META.some((k) => k.value === draft.kind)) {
        setKind(draft.kind);
      }
      if (draft.title) setTitle(String(draft.title).slice(0, 40));
      const start = parseDateTime(draft.startAt);
      if (start) {
        setStartDate(start.date);
        setStartTime(start.time);
      }
      const end = parseDateTime(draft.endAt);
      if (end) {
        setEndDate(end.date);
        setEndTime(end.time);
      }
      if (draft.confirmCode) setConfirmCode(String(draft.confirmCode).slice(0, 30));
      if (draft.address) setAddress(String(draft.address).slice(0, 60));
      Taro.showToast({ title: '已识别，请确认后保存', icon: 'none' });
    } catch (e: any) {
      console.error('[bookings] 截图识别失败:', e?.message || e);
      Taro.showToast({ title: e?.message || '识别失败，请手动填写', icon: 'none' });
    } finally {
      setOcrLoading(false);
    }
  };

  const submit = async () => {
    if (!title.trim()) {
      Taro.showToast({ title: '请填写名称', icon: 'none' });
      return;
    }
    if (!startDate) {
      Taro.showToast({ title: '请选择日期', icon: 'none' });
      return;
    }
    const startAt = `${startDate} ${startTime || '00:00'}`;
    const endAt = endDate ? `${endDate} ${endTime || '00:00'}` : undefined;
    // 'YYYY-MM-DD HH:mm' 字典序即时间序，避免依赖 dayjs 自定义格式解析
    if (endAt && endAt.localeCompare(startAt) < 0) {
      Taro.showToast({ title: '结束时间早于开始时间', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      // weapp：本地照片先传云存储拿 fileID（H5 直接存本地路径）
      let photoIds = photos;
      if (isWeapp && photos.length > 0) {
        const stamp = Date.now();
        const uploaded: string[] = [];
        for (let i = 0; i < photos.length; i++) {
          try {
            uploaded.push(
              await uploadCheckinPhoto(`bookings/${tripId}/${stamp}_${i}.jpg`, photos[i])
            );
          } catch (err) {
            console.error('[bookings] 照片上传失败:', err);
          }
        }
        photoIds = uploaded;
      }
      await bookingApi.addBooking({
        tripId,
        kind,
        title: title.trim(),
        startAt,
        endAt,
        confirmCode: confirmCode.trim() || undefined,
        address: address.trim() || undefined,
        photos: photoIds,
        note: note.trim() || undefined,
        visibility
      });
      setSheetOpen(false);
      Taro.showToast({ title: '已保存', icon: 'success' });
      load(true);
    } catch (e: any) {
      console.error('[bookings] 保存失败:', e);
      Taro.showToast({ title: e?.message || '保存失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  const removeBooking = (b: Booking) => {
    Taro.showModal({
      title: '删除预订',
      content: `删除「${b.title}」？删除后不可恢复`,
      confirmColor: '#2E4B3F',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await bookingApi.deleteBooking(b._id);
          Taro.showToast({ title: '已删除', icon: 'success' });
          load(true);
        } catch (e: any) {
          console.error('[bookings] 删除失败:', e?.message || e);
          Taro.showToast({ title: e?.message || '删除失败', icon: 'none' });
        }
      }
    });
  };

  if (loading) {
    return (
      <View className={styles.page}>
        <View className={styles.loadingBox}>
          <Text className={styles.loadingText}>正在整理票据…</Text>
        </View>
      </View>
    );
  }

  if (!trip) {
    return (
      <View className={styles.page}>
        <Empty icon='ticket' title='出行不存在' desc='请从行程详情进入预订与票据' />
      </View>
    );
  }

  return (
    <View className={styles.page}>
      {/* 顶部标题 */}
      <View className={styles.header}>
        <Text className={styles.title}>预订与票据</Text>
        <Text className={styles.sub}>
          {trip.title} · {bookings.length} 条记录，按日期排列
        </Text>
      </View>

      {/* 按日期分组的票据卡片 */}
      {bookings.length === 0 ? (
        <Empty
          icon='ticket'
          title='还没有预订与票据'
          desc='录入住宿、交通和门票，行程中随时查看'
          actionText='新增预订'
          onAction={openSheet}
        />
      ) : (
        groups.map((g) => (
          <View key={g.day} className={styles.dayGroup}>
            <View className={styles.dayHead}>
              <Text className={styles.dayLabel}>{dayLabel(g.day)}</Text>
              <Text className={styles.dayCount}>{g.items.length} 项</Text>
            </View>
            {g.items.map((b) => {
              const meta = KIND_META.find((k) => k.value === b.kind) || KIND_META[0];
              const mine = b._openid === user?._openid;
              return (
                <View key={b._id} className={styles.card}>
                  <View className={styles.cardTop}>
                    <Tag label={meta.label} icon={meta.icon} readonly size='sm' />
                    <Text className={styles.cardTitle}>{b.title}</Text>
                    {b.visibility === 'self' && (
                      <View className={styles.selfBadge}>
                        <Icon name='id' size={20} color='#B98E5F' />
                        <Text className={styles.selfText}>仅自己</Text>
                      </View>
                    )}
                  </View>
                  <View className={styles.metaRow}>
                    <Icon name='clock' size={22} color='#B0A89A' />
                    <Text className={styles.metaText}>
                      {dayjs(b.startAt).format('M月D日 HH:mm')}
                      {b.endAt ? ` 至 ${dayjs(b.endAt).format('M月D日 HH:mm')}` : ''}
                    </Text>
                  </View>
                  {b.confirmCode && (
                    <View className={styles.metaRow}>
                      <Icon name='receipt' size={22} color='#B0A89A' />
                      <Text className={styles.metaText}>确认号 {b.confirmCode}</Text>
                    </View>
                  )}
                  {b.address && (
                    <View className={styles.metaRow}>
                      <Icon name='pin' size={22} color='#B0A89A' />
                      <Text className={styles.metaText}>{b.address}</Text>
                    </View>
                  )}
                  {b.note && <Text className={styles.note}>{b.note}</Text>}
                  {b.photos.length > 0 && (
                    <View className={styles.photoWrap}>
                      <PhotoGrid photos={b.photos} cols={3} />
                    </View>
                  )}
                  {mine && (
                    <View className={styles.cardFoot}>
                      <View className={styles.deleteBtn} onClick={() => removeBooking(b)}>
                        <Icon name='trash' size={22} color='#C25B4E' />
                        <Text className={styles.deleteText}>删除</Text>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        ))
      )}

      {/* 底部固定操作条 */}
      {bookings.length > 0 && (
        <View className={styles.footer}>
          <Button type='primary' size='lg' block icon='plus' onClick={openSheet}>
            新增预订
          </Button>
        </View>
      )}

      {/* 新增预订抽屉（半屏，ReportDrawer 同款进场动效） */}
      {sheetOpen && (
        <View className={styles.mask} onClick={() => setSheetOpen(false)}>
          <View className={styles.sheet} onClick={(e) => e.stopPropagation()}>
            <View className={styles.sheetHead}>
              <Text className={styles.sheetTitle}>新增预订</Text>
              <View className={styles.sheetClose} onClick={() => setSheetOpen(false)}>
                <Icon name='close' size={28} color='#8B857A' />
              </View>
            </View>

            <Button
              type='secondary'
              size='md'
              block
              icon='sparkles'
              loading={ocrLoading}
              onClick={runOcr}
            >
              {ocrLoading ? '正在识别截图…' : '截图识别预填'}
            </Button>
            <Text className={styles.ocrHint}>
              上传高铁票、机票、酒店订单或门票截图，识别结果确认后再保存；也可以直接手动填写
            </Text>

            {/* 类别 */}
            <Text className={styles.fieldLabel}>类别</Text>
            <View className={styles.chipRow}>
              {KIND_META.map((k) => (
                <View
                  key={k.value}
                  className={`${styles.chip} ${kind === k.value ? styles.chipOn : ''}`}
                  onClick={() => setKind(k.value)}
                >
                  <View className={styles.chipInner}>
                    <Icon name={k.icon} size={22} color={kind === k.value ? '#8A6B3F' : '#8B857A'} />
                    <Text className={`${styles.chipText} ${kind === k.value ? styles.chipTextOn : ''}`}>
                      {k.label}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            {/* 名称 */}
            <Text className={styles.fieldLabel}>名称</Text>
            <Input
              className={styles.input}
              placeholder='如：海螺沟温泉酒店 / 哈尔滨到漠河火车'
              value={title}
              maxlength={40}
              onInput={(e) => setTitle(e.detail.value)}
            />

            {/* 开始时间 */}
            <Text className={styles.fieldLabel}>开始时间</Text>
            <View className={styles.dateRow}>
              <Picker
                mode='date'
                value={startDate}
                onChange={(e) => setStartDate(e.detail.value)}
              >
                <View className={styles.dateCell}>
                  <Text className={styles.dateValue}>{startDate}</Text>
                </View>
              </Picker>
              <Picker
                mode='time'
                value={startTime}
                onChange={(e) => setStartTime(e.detail.value)}
              >
                <View className={styles.dateCell}>
                  <Text className={styles.dateValue}>{startTime}</Text>
                </View>
              </Picker>
            </View>

            {/* 结束时间（选填） */}
            <Text className={styles.fieldLabel}>结束时间（选填）</Text>
            <View className={styles.dateRow}>
              <Picker
                mode='date'
                value={endDate || startDate}
                onChange={(e) => setEndDate(e.detail.value)}
              >
                <View className={styles.dateCell}>
                  <Text className={endDate ? styles.dateValue : styles.datePlaceholder}>
                    {endDate || '选择日期'}
                  </Text>
                </View>
              </Picker>
              <Picker
                mode='time'
                value={endTime}
                onChange={(e) => setEndTime(e.detail.value)}
              >
                <View className={styles.dateCell}>
                  <Text className={styles.dateValue}>{endTime}</Text>
                </View>
              </Picker>
              {endDate && (
                <View className={styles.clearEnd} onClick={() => setEndDate('')}>
                  <Text className={styles.clearEndText}>清除</Text>
                </View>
              )}
            </View>

            {/* 确认号 / 地址 */}
            <Text className={styles.fieldLabel}>确认号（选填）</Text>
            <Input
              className={styles.input}
              placeholder='订单号、票号或取票码'
              value={confirmCode}
              maxlength={30}
              onInput={(e) => setConfirmCode(e.detail.value)}
            />
            <Text className={styles.fieldLabel}>地址（选填）</Text>
            <Input
              className={styles.input}
              placeholder='如：甘孜州泸定县磨西镇'
              value={address}
              maxlength={60}
              onInput={(e) => setAddress(e.detail.value)}
            />

            {/* 备注 */}
            <Text className={styles.fieldLabel}>备注（选填）</Text>
            <View className={styles.noteBox}>
              <Textarea
                className={styles.noteArea}
                value={note}
                maxlength={NOTE_MAX_LEN}
                placeholder='集合方式、车牌、取票提示等'
                placeholderClass={styles.notePlaceholder}
                onInput={(e) => setNote(e.detail.value.slice(0, NOTE_MAX_LEN))}
              />
              <Text className={styles.noteCount}>
                {note.length}/{NOTE_MAX_LEN}
              </Text>
            </View>

            {/* 可见性 */}
            <Text className={styles.fieldLabel}>可见范围</Text>
            <View className={styles.chipRow}>
              {VISIBILITY_OPTIONS.map((v) => (
                <View
                  key={v.value}
                  className={`${styles.chip} ${visibility === v.value ? styles.chipOn : ''}`}
                  onClick={() => setVisibility(v.value)}
                >
                  <View className={styles.chipInner}>
                    <Icon
                      name={v.icon}
                      size={22}
                      color={visibility === v.value ? '#8A6B3F' : '#8B857A'}
                    />
                    <Text
                      className={`${styles.chipText} ${
                        visibility === v.value ? styles.chipTextOn : ''
                      }`}
                    >
                      {v.label}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            {/* 订单截图 */}
            <Text className={styles.fieldLabel}>订单截图（选填，最多 {MAX_BOOKING_PHOTOS} 张）</Text>
            <View className={styles.photoRow}>
              {photos.length > 0 && (
                <PhotoGrid photos={photos} cols={3} onRemove={removePhoto} />
              )}
              {photos.length < MAX_BOOKING_PHOTOS && (
                <View className={styles.photoAdd} onClick={choosePhoto}>
                  <Icon name='camera' size={40} color='#B0A89A' />
                  <Text className={styles.photoAddText}>添加照片</Text>
                </View>
              )}
            </View>

            <View className={styles.sheetActions}>
              <Button
                type='primary'
                size='lg'
                block
                loading={submitting}
                onClick={submit}
              >
                {submitting ? '保存中…' : '保存预订'}
              </Button>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default BookingsPage;
