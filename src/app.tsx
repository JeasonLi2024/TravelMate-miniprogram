import { useEffect } from 'react';
import Taro from '@tarojs/taro';
import { useDidShow, useDidHide } from '@tarojs/taro';
import { flushUploadQueue } from '@/stores/uploadQueue';
// 全局样式
import './app.scss';

function App(props) {
  useEffect(() => {
    // 微信小程序端初始化云开发；环境 ID 部署阶段通过 MCP envQuery 回填
    if (process.env.TARO_ENV === 'weapp') {
      try {
        Taro.cloud.init({ env: 'cloud1-d3gzdlhfm7897bdd6', traceUser: true });
        console.info('[App] 云开发初始化完成');
        // 冷启动（含进程被系统回收后重新打开）：云开发就绪后立即续传离线打卡队列
        void flushUploadQueue();
      } catch (err) {
        console.error('[App] 云开发初始化失败:', err);
      }
    }
  }, []);

  useEffect(() => {
    // 网络恢复即续传离线打卡队列：应用级只注册一次
    if (process.env.TARO_ENV !== 'weapp') return;
    const onNetworkChange = (res: Taro.onNetworkStatusChange.CallbackResult) => {
      if (res.isConnected) void flushUploadQueue();
    };
    Taro.onNetworkStatusChange(onNetworkChange);
    return () => Taro.offNetworkStatusChange(onNetworkChange);
  }, []);

  // 对应 onShow：回到小程序（切前台）时续传离线打卡队列；冷启动由上面的初始化 effect 触发
  useDidShow(() => {
    void flushUploadQueue();
  });

  // 对应 onHide
  useDidHide(() => {});

  return props.children;
}

export default App;
