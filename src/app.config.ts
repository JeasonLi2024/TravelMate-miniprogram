export default defineAppConfig({
  pages: [
    'pages/index/index',
    'pages/discover/discover',
    'pages/profile/profile',
    'pages/profile/travel-profile',
    'pages/interests/interests',
    'pages/recommend/result',
    'pages/blindbox/draw',
    'pages/blindbox/reveal',
    'pages/trip/create',
    'pages/trip/detail',
    'pages/trip/sharecard',
    'pages/vote/create',
    'pages/vote/detail',
    'pages/guide/generate',
    'pages/guide/view',
    'pages/checkin/timeline',
    'pages/checkin/publish',
    'pages/stats/index'
  ],
  subPackages: [
    {
      root: 'subpackages/review',
      pages: [
        'pages/map/index',
        'pages/map/marauders',
        'pages/story/view',
        'pages/videopack/view',
        'pages/checklist/index',
        'pages/bills/index',
        'pages/blindbox-records/index',
        'pages/bookings/index',
        'pages/poster/index'
      ]
    },
    {
      root: 'subpackages/social',
      pages: ['pages/square/index', 'pages/publish/index', 'pages/onboarding/index']
    },
    {
      root: 'subpackages/admin',
      pages: ['pages/index/index']
    }
  ],
  tabBar: {
    color: '#8B857A',
    selectedColor: '#2E4B3F',
    backgroundColor: '#FFFFFF',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/index/index',
        text: '首页',
        iconPath: 'assets/tabbar/home.png',
        selectedIconPath: 'assets/tabbar/home-selected.png'
      },
      {
        pagePath: 'pages/discover/discover',
        text: '发现',
        iconPath: 'assets/tabbar/discover.png',
        selectedIconPath: 'assets/tabbar/discover-selected.png'
      },
      {
        pagePath: 'pages/profile/profile',
        text: '我的',
        iconPath: 'assets/tabbar/profile.png',
        selectedIconPath: 'assets/tabbar/profile-selected.png'
      }
    ]
  },
  // 组件按需注入：仅注入当前访问页面声明的自定义组件，降低启动注入量与内存占用
  // https://developers.weixin.qq.com/miniprogram/dev/framework/ability/lazyload.html
  lazyCodeLoading: 'requiredComponents',
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#F8F6F1',
    navigationBarTitleText: '出行搭子',
    navigationBarTextStyle: 'black'
  },
  permission: {
    'scope.userLocation': {
      desc: '用于在地图上展示你的位置与「我到了」位置汇报'
    }
  },
  requiredPrivateInfos: ['getLocation']
})
