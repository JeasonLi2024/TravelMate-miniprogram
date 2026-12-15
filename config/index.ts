import { defineConfig, type UserConfigExport } from '@tarojs/cli';
import TsconfigPathsPlugin from 'tsconfig-paths-webpack-plugin';
import devConfig from './dev';
import prodConfig from './prod';
// https://taro-docs.jd.com/docs/next/config#defineconfig-辅助函数
const isWeappBuild = process.env.TARO_ENV === 'weapp';
export default defineConfig<'webpack5'>(async (merge, { command, mode }) => {
  const baseConfig: UserConfigExport<'webpack5'> = {
    projectName: 'travelmate',
    date: '2025-12-10',
    designWidth: 375,
    deviceRatio: {
      640: 2.34 / 2,
      750: 1,
      375: 2,
      828: 1.81 / 2,
    },
    sourceRoot: 'src',
    outputRoot: process.env.TARO_OUTPUT_DIR || 'dist',
    plugins: ['@tarojs/plugin-html'],
    // 地图 Key 注入方式（Taro 4.1.9 源码确认）：CLI 读取根目录 .env 的 TARO_APP_* → 写入 config.env → DefinePlugin 定义 process.env.TARO_APP_*（weapp 与 h5 同一路径）
    // 这里再兜底定义一次：.env 缺少变量时也产出空串定义，否则源码里未被替换的 process.env 表达式会在运行期抛「process is not defined」（小程序 / H5 运行时无 process），无法静默降级
    defineConstants: {
      // H5 公开演示包不注入个人地图 WebService Key，避免前端产物泄露（仍保留静态定义以防 process is not defined）
      'process.env.TARO_APP_QQMAP_KEY': JSON.stringify(
        isWeappBuild ? process.env.TARO_APP_QQMAP_KEY || '' : ''
      ),
      'process.env.TARO_APP_AMAP_KEY': JSON.stringify(
        isWeappBuild ? process.env.TARO_APP_AMAP_KEY || '' : ''
      ),
      // 订阅消息模板 ID（小程序后台申请后填入根目录 .env）：留空时订阅授权整体静默跳过，不弹窗、不阻断
      'process.env.TARO_APP_SUB_TPL_TRIP_REMIND': JSON.stringify(process.env.TARO_APP_SUB_TPL_TRIP_REMIND || ''),
      'process.env.TARO_APP_SUB_TPL_VOTE_CLOSED': JSON.stringify(process.env.TARO_APP_SUB_TPL_VOTE_CLOSED || ''),
    },
    copy: {
      patterns: [],
      options: {},
    },
    framework: 'react',
    compiler: {
      type: 'webpack5',
      prebundle: {
        enable: false,
      },
    },
    cache: {
      enable: true, // Webpack 持久化缓存：二次编译提速（基于内容哈希，改动必重编）
    },
    mini: {
      postcss: {
        pxtransform: {
          enable: true,
          config: {
            selectorBlackList: ['nut-'],
          },
        },
        cssModules: {
          enable: true, // 开启 CSS Modules
          config: {
            namingPattern: 'module', // 仅 *.module.scss 生效
            generateScopedName: '[name]__[local]___[hash:base64:5]',
          },
        },
      },
      webpackChain(chain) {
        chain.resolve.plugin('tsconfig-paths').use(TsconfigPathsPlugin);
      },
    },
    h5: {
      publicPath: './',
      staticDirectory: 'static',
      output: {
        filename: 'js/[name].[hash:8].js',
        chunkFilename: 'js/[name].[chunkhash:8].js',
      },
      miniCssExtractPluginOption: {
        ignoreOrder: true,
        filename: 'css/[name].[hash].css',
        chunkFilename: 'css/[name].[chunkhash].css',
      },
      postcss: {
        autoprefixer: {
          enable: true,
          config: {},
        },
        cssModules: {
          enable: true, // 开启 CSS Modules
          config: {
            namingPattern: 'module', // 仅 *.module.scss 生效
            generateScopedName: '[name]__[local]___[hash:base64:5]',
          },
        },
        pxtransform: {
          enable: true,
          config: {
            selectorBlackList: ['body'],
            baseFontSize: 37.5,
            unitPrecision: 5,
          },
        },
      },
      webpackChain(chain) {
        chain.resolve.plugin('tsconfig-paths').use(TsconfigPathsPlugin);
      },
    },
    rn: {
      appName: 'taroDemo',
      postcss: {
        cssModules: {
          enable: true,
        },
      },
    },
  };
  if (process.env.NODE_ENV === 'development') {
    // 本地开发构建配置（不混淆压缩）
    return merge({}, baseConfig, devConfig);
  }
  // 生产构建配置（默认开启压缩混淆等）
  return merge({}, baseConfig, prodConfig);
});
