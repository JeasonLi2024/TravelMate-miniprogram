import Taro from '@tarojs/taro'

// 静态引入全部 mock 模块：动态 import 模板字符串在 H5 打包下 chunk 加载不可靠
import loginMock from '../data/login'
import tripsMock from '../data/trips'
import { publiccardMock } from '../data/publiccard'
import reportsMock from '../data/reports'
import votesMock from '../data/votes'
import aiMock from '../data/ai'
import checkinsMock from '../data/checkins'
import statsMock from '../data/stats'
import storiesMock from '../data/stories'
import videopacksMock from '../data/videopacks'
import billsMock from '../data/bills'
import weatherMock from '../data/weather'
import squareMock from '../data/square'

const MOCKS: Record<string, (data: any) => any> = {
  login: loginMock,
  trips: tripsMock,
  publiccard: publiccardMock,
  reports: reportsMock,
  votes: votesMock,
  ai: aiMock,
  checkins: checkinsMock,
  stats: statsMock,
  stories: storiesMock,
  videopacks: videopacksMock,
  bills: billsMock,
  weather: weatherMock,
  square: squareMock
}

const isWeapp = process.env.TARO_ENV === 'weapp'

export async function callFunction<T = any>(
  name: string,
  data?: Record<string, any>
): Promise<T> {
  if (!isWeapp) {
    const mockModule = MOCKS[name]
    if (!mockModule) throw new Error(`mock 不存在: ${name}`)
    return mockModule(data) as T
  }
  const res = await Taro.cloud.callFunction({ name, data })
  const result = res.result as { code: number; message: string; data: T }
  if (result.code !== 0) {
    console.error(`[Cloud] ${name} failed:`, result.message)
    throw new Error(result.message || '请求失败')
  }
  return result.data
}

export function getDatabase() {
  if (!isWeapp) {
    return null
  }
  return Taro.cloud.database()
}
