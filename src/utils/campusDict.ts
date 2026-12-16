// ============================================
// 全国高校与大学城词典（纯端侧检索，零网络请求）
// 覆盖全国主要 985 / 211 / 双一流及高频大学城片区
// ============================================

export interface CampusEntry {
  name: string;
  aliases: string[];
  city: string;
  district: string;
}

export const CAMPUS_DICT: CampusEntry[] = [
  // ---------- 北京 (29) ----------
  { name: '北京大学', aliases: ['北大', 'PKU', '燕园'], city: '北京', district: '海淀·中关村' },
  { name: '清华大学', aliases: ['清华', 'THU', '水木'], city: '北京', district: '海淀·五道口' },
  { name: '中国人民大学', aliases: ['人大', 'RUC'], city: '北京', district: '海淀·中关村' },
  { name: '北京航空航天大学', aliases: ['北航', 'BUAA'], city: '北京', district: '海淀·学院路 / 沙河' },
  { name: '北京理工大学', aliases: ['北理', '北理工', 'BIT'], city: '北京', district: '海淀·魏公村 / 良乡' },
  { name: '北京师范大学', aliases: ['北师大', 'BNU'], city: '北京', district: '海淀·新街口' },
  { name: '北京邮电大学', aliases: ['北邮', 'BUPT'], city: '北京', district: '海淀·西土城 / 沙河' },
  { name: '中国农业大学', aliases: ['中农', '农大', 'CAU'], city: '北京', district: '海淀·学院路' },
  { name: '北京交通大学', aliases: ['北交', '北交大', 'BJTU'], city: '北京', district: '海淀·西直门' },
  { name: '北京科技大学', aliases: ['北科', '北科大', 'USTB'], city: '北京', district: '海淀·学院路' },
  { name: '北京化工大学', aliases: ['北化', 'BUCT'], city: '北京', district: '朝阳·和平街 / 昌平' },
  { name: '北京工业大学', aliases: ['北工大', 'BJUT'], city: '北京', district: '朝阳·平乐园' },
  { name: '对外经济贸易大学', aliases: ['贸大', '外经贸', 'UIBE'], city: '北京', district: '朝阳·惠新东街' },
  { name: '中央财经大学', aliases: ['央财', 'CUFE'], city: '北京', district: '海淀·学院南路 / 沙河' },
  { name: '中国政法大学', aliases: ['法大', 'CUPL'], city: '北京', district: '海淀·学院路 / 昌平' },
  { name: '北京外国语大学', aliases: ['北外', 'BFSU'], city: '北京', district: '海淀·魏公村' },
  { name: '中国传媒大学', aliases: ['中传', 'CUC'], city: '北京', district: '朝阳·定福庄' },
  { name: '中央民族大学', aliases: ['民大', 'MUC'], city: '北京', district: '海淀·魏公村 / 丰台' },
  { name: '北京林业大学', aliases: ['北林', 'BFU'], city: '北京', district: '海淀·清华东路' },
  { name: '中国地质大学（北京）', aliases: ['地大北京', '北地', 'CUGB'], city: '北京', district: '海淀·学院路' },
  { name: '中国矿业大学（北京）', aliases: ['矿大北京', 'CUMTB'], city: '北京', district: '海淀·学院路 / 沙河' },
  { name: '中国石油大学（北京）', aliases: ['石大北京', 'CUP'], city: '北京', district: '昌平·沙河' },
  { name: '华北电力大学', aliases: ['华电', 'NCEPU'], city: '北京', district: '昌平·回龙观' },
  { name: '北京中医药大学', aliases: ['北中医', 'BUCM'], city: '北京', district: '朝阳·和平街 / 良乡' },
  { name: '首都师范大学', aliases: ['首师大', 'CNU'], city: '北京', district: '海淀·花园桥 / 良乡' },
  { name: '北京语言大学', aliases: ['北语', 'BLCU'], city: '北京', district: '海淀·五道口' },
  { name: '北京体育大学', aliases: ['北体', 'BSU'], city: '北京', district: '海淀·上地' },
  { name: '外交学院', aliases: ['CFAU'], city: '北京', district: '西城·展览路 / 沙河' },
  { name: '中国科学院大学', aliases: ['国科大', 'UCAS'], city: '北京', district: '怀柔·雁栖湖' },

  // ---------- 上海 (16) ----------
  { name: '复旦大学', aliases: ['复旦', 'FDU'], city: '上海', district: '杨浦·五角场' },
  { name: '上海交通大学', aliases: ['上交', '交大', 'SJTU'], city: '上海', district: '闵行·江川 / 徐汇' },
  { name: '同济大学', aliases: ['同济', 'TJU'], city: '上海', district: '杨浦·四平路 / 嘉定' },
  { name: '华东师范大学', aliases: ['华师大', 'ECNU'], city: '上海', district: '闵行·紫竹 / 普陀' },
  { name: '华东理工大学', aliases: ['华理', 'ECUST'], city: '上海', district: '徐汇·梅陇 / 奉贤' },
  { name: '上海财经大学', aliases: ['上财', 'SUFE'], city: '上海', district: '杨浦·五角场' },
  { name: '上海大学', aliases: ['上大', 'SHU'], city: '上海', district: '宝山·大场 / 延长' },
  { name: '东华大学', aliases: ['东华', 'DHU'], city: '上海', district: '松江大学城 / 延安西路' },
  { name: '上海外国语大学', aliases: ['上外', 'SISU'], city: '上海', district: '松江大学城 / 虹口' },
  { name: '华东政法大学', aliases: ['华政', 'ECUPL'], city: '上海', district: '松江大学城 / 长宁' },
  { name: '上海理工大学', aliases: ['上理', 'USST'], city: '上海', district: '杨浦·军工路' },
  { name: '上海师范大学', aliases: ['上师大', 'SHNU'], city: '上海', district: '徐汇 / 奉贤大学城' },
  { name: '上海海事大学', aliases: ['海事', 'SMU'], city: '上海', district: '浦东·临港大学城' },
  { name: '上海海洋大学', aliases: ['上洋', 'SHOU'], city: '上海', district: '浦东·临港大学城' },
  { name: '上海科技大学', aliases: ['上科大', 'ShanghaiTech'], city: '上海', district: '浦东·张江科学城' },
  { name: '上海对外经贸大学', aliases: ['上经贸大', 'SUIBE'], city: '上海', district: '松江大学城' },

  // ---------- 南京 (15) ----------
  { name: '南京大学', aliases: ['南大', 'NJU'], city: '南京', district: '鼓楼 / 仙林大学城' },
  { name: '东南大学', aliases: ['东大', 'SEU'], city: '南京', district: '鼓楼·四牌楼 / 江宁九龙湖' },
  { name: '南京航空航天大学', aliases: ['南航', 'NUAA'], city: '南京', district: '江宁大学城 / 秦淮御道街' },
  { name: '南京理工大学', aliases: ['南理工', 'NJUST'], city: '南京', district: '玄武·孝陵卫' },
  { name: '南京师范大学', aliases: ['南师大', 'NNU'], city: '南京', district: '仙林大学城 / 鼓楼随园' },
  { name: '河海大学', aliases: ['河海', 'HHU'], city: '南京', district: '鼓楼·西康路 / 江宁大学城' },
  { name: '南京邮电大学', aliases: ['南邮', 'NJUPT'], city: '南京', district: '仙林大学城 / 鼓楼三牌楼' },
  { name: '中国药科大学', aliases: ['药大', 'CPU'], city: '南京', district: '江宁大学城 / 鼓楼玄武门' },
  { name: '南京农业大学', aliases: ['南农', 'NAU'], city: '南京', district: '玄武·卫岗 / 浦口' },
  { name: '南京信息工程大学', aliases: ['南信大', 'NUIST'], city: '南京', district: '江北新区·浦口' },
  { name: '南京林业大学', aliases: ['南林', 'NJFU'], city: '南京', district: '玄武·新庄' },
  { name: '南京中医药大学', aliases: ['南中医', 'NJUCM'], city: '南京', district: '仙林大学城 / 汉中门' },
  { name: '南京财经大学', aliases: ['南财', 'NUFE'], city: '南京', district: '仙林大学城' },
  { name: '南京工业大学', aliases: ['南工大', 'NJTech'], city: '南京', district: '江北新区·江浦' },
  { name: '南京审计大学', aliases: ['南审', 'NAUD'], city: '南京', district: '浦口·老山' },

  // ---------- 成都 (12) ----------
  { name: '四川大学', aliases: ['川大', 'SCU', '望江'], city: '成都', district: '武侯·望江 / 双流·江安' },
  { name: '电子科技大学', aliases: ['成电', '电子科大', 'UESTC'], city: '成都', district: '郫都·清水河 / 沙河' },
  { name: '西南交通大学', aliases: ['西南交大', 'SWJTU'], city: '成都', district: '郫都·犀浦 / 金牛九里' },
  { name: '西南财经大学', aliases: ['西财', 'SWUFE'], city: '成都', district: '温江·柳林 / 青羊光华' },
  { name: '四川农业大学', aliases: ['川农', 'SICAU'], city: '成都', district: '温江大学城' },
  { name: '四川师范大学', aliases: ['川师大', 'SICNU'], city: '成都', district: '锦江·狮子山 / 龙泉驿' },
  { name: '成都理工大学', aliases: ['成理', 'CDUT'], city: '成都', district: '成华·二仙桥' },
  { name: '西南石油大学', aliases: ['西南石大', 'SWPU'], city: '成都', district: '新都大学城' },
  { name: '成都中医药大学', aliases: ['成中医', 'CDUTCM'], city: '成都', district: '温江大学城' },
  { name: '西南民族大学', aliases: ['西南民大', 'SWUN'], city: '成都', district: '双流·航空港 / 武侯' },
  { name: '成都信息工程大学', aliases: ['成信大', 'CUIT'], city: '成都', district: '双流·航空港 / 龙泉' },
  { name: '成都大学', aliases: ['成大', 'CDU'], city: '成都', district: '龙泉驿·十陵' },

  // ---------- 武汉 (13) ----------
  { name: '武汉大学', aliases: ['武大', 'WHU', '珞珈山'], city: '武汉', district: '武昌·珞珈山' },
  { name: '华中科技大学', aliases: ['华科', '华中大', 'HUST'], city: '武汉', district: '洪山·光谷喻家山' },
  { name: '武汉理工大学', aliases: ['武理', 'WHUT'], city: '武汉', district: '洪山·马房山 / 余家头' },
  { name: '华中师范大学', aliases: ['华师', '桂子山', 'CCNU'], city: '武汉', district: '洪山·广埠屯' },
  { name: '中南财经政法大学', aliases: ['中南大', 'ZUEL'], city: '武汉', district: '洪山·南湖光谷' },
  { name: '华中农业大学', aliases: ['华农', 'HZAU'], city: '武汉', district: '洪山·狮子山' },
  { name: '中国地质大学（武汉）', aliases: ['地大武汉', 'CUG'], city: '武汉', district: '洪山·光谷鲁磨路' },
  { name: '湖北大学', aliases: ['湖大', 'HUBU'], city: '武汉', district: '武昌·沙湖' },
  { name: '武汉科技大学', aliases: ['武科大', 'WUST'], city: '武汉', district: '洪山·黄家湖 / 青山' },
  { name: '中南民族大学', aliases: ['中南民大', 'SCMUEC'], city: '武汉', district: '洪山·光谷民族大道' },
  { name: '武汉工程大学', aliases: ['武工大', 'WIT'], city: '武汉', district: '洪山·光谷流芳' },
  { name: '湖北工业大学', aliases: ['湖工大', 'HBUT'], city: '武汉', district: '洪山·南李路' },
  { name: '武汉纺织大学', aliases: ['纺大', 'WTU'], city: '武汉', district: '江夏·阳光大道' },

  // ---------- 西安 / 咸阳 (13) ----------
  { name: '西安交通大学', aliases: ['西交', 'XJTU'], city: '西安', district: '碑林·兴庆 / 西咸创新港' },
  { name: '西北工业大学', aliases: ['西工大', 'NWPU'], city: '西安', district: '碑林·友谊 / 长安大学城' },
  { name: '西安电子科技大学', aliases: ['西电', 'XDU'], city: '西安', district: '长安大学城 / 雁塔太白' },
  { name: '陕西师范大学', aliases: ['陕师大', 'SNNU'], city: '西安', district: '长安大学城 / 雁塔' },
  { name: '西北大学', aliases: ['西大', 'NWU'], city: '西安', district: '长安大学城 / 碑林太白' },
  { name: '长安大学', aliases: ['长大', 'CHD'], city: '西安', district: '雁塔·小寨 / 渭水' },
  { name: '西安建筑科技大学', aliases: ['西建大', 'XAUAT'], city: '西安', district: '碑林·雁塔路 / 草堂' },
  { name: '西北政法大学', aliases: ['西政', 'NWUPL'], city: '西安', district: '长安大学城 / 雁塔' },
  { name: '西安理工大学', aliases: ['西理工', 'XAUT'], city: '西安', district: '碑林·金花 / 雁塔曲江' },
  { name: '西安邮电大学', aliases: ['西邮', 'XUPT'], city: '西安', district: '长安大学城 / 雁塔' },
  { name: '西安外国语大学', aliases: ['西外', 'XISU'], city: '西安', district: '长安大学城 / 雁塔' },
  { name: '西安科技大学', aliases: ['西科', 'XUST'], city: '西安', district: '雁塔 / 临潼' },
  { name: '西北农林科技大学', aliases: ['西农', 'NWAFU'], city: '咸阳', district: '杨凌示范区' },

  // ---------- 广州 (14) ----------
  { name: '中山大学', aliases: ['中大', 'SYSU', '康乐园'], city: '广州', district: '海珠·新港西 / 番禺大学城' },
  { name: '华南理工大学', aliases: ['华工', 'SCUT'], city: '广州', district: '天河·五山 / 番禺大学城' },
  { name: '暨南大学', aliases: ['暨大', 'JNU'], city: '广州', district: '天河·石牌 / 番禺大学城' },
  { name: '华南师范大学', aliases: ['华师', 'SCNU'], city: '广州', district: '天河·石牌 / 番禺大学城' },
  { name: '华南农业大学', aliases: ['华农', 'SCAU'], city: '广州', district: '天河·五山' },
  { name: '广东工业大学', aliases: ['广工', 'GDUT'], city: '广州', district: '番禺大学城 / 天河龙洞' },
  { name: '广州大学', aliases: ['广大', 'GZHU'], city: '广州', district: '番禺大学城' },
  { name: '广东外语外贸大学', aliases: ['广外', 'GDUFS'], city: '广州', district: '白云山 / 番禺大学城' },
  { name: '南方医科大学', aliases: ['南医大', 'SMU'], city: '广州', district: '白云·京溪' },
  { name: '广州医科大学', aliases: ['广医', 'GMU'], city: '广州', district: '番禺·新造 / 越秀' },
  { name: '广州中医药大学', aliases: ['广中医', 'GZUCM'], city: '广州', district: '番禺大学城' },
  { name: '广东财经大学', aliases: ['广财', 'GDUFE'], city: '广州', district: '海珠·仑头' },
  { name: '广东药科大学', aliases: ['广药', 'GDPU'], city: '广州', district: '番禺大学城' },
  { name: '广州美术学院', aliases: ['广美', 'GAFA'], city: '广州', district: '番禺大学城 / 昌岗' },

  // ---------- 杭州 (11) ----------
  { name: '浙江大学', aliases: ['浙大', 'ZJU'], city: '杭州', district: '西湖·紫金港 / 玉泉' },
  { name: '杭州电子科技大学', aliases: ['杭电', 'HDU'], city: '杭州', district: '钱塘·下沙高教园' },
  { name: '浙江工业大学', aliases: ['浙工大', 'ZJUT'], city: '杭州', district: '西湖·朝晖 / 屏峰' },
  { name: '浙江理工大学', aliases: ['浙理', 'ZSTU'], city: '杭州', district: '钱塘·下沙高教园' },
  { name: '杭州师范大学', aliases: ['杭师大', 'HZNU'], city: '杭州', district: '余杭·仓前 / 下沙' },
  { name: '浙江工商大学', aliases: ['浙商大', 'ZJSU'], city: '杭州', district: '钱塘·下沙高教园' },
  { name: '中国美术学院', aliases: ['国美', 'CAA'], city: '杭州', district: '西湖·象山 / 南山' },
  { name: '中国计量大学', aliases: ['中量大', 'CJLU'], city: '杭州', district: '钱塘·下沙高教园' },
  { name: '浙江财经大学', aliases: ['浙财', 'ZUFE'], city: '杭州', district: '钱塘·下沙高教园' },
  { name: '浙江中医药大学', aliases: ['浙中医', 'ZCMU'], city: '杭州', district: '滨江高教园 / 富阳' },
  { name: '浙江传媒学院', aliases: ['浙传', 'CUZ'], city: '杭州', district: '钱塘·下沙高教园' },

  // ---------- 长沙 (7) ----------
  { name: '中南大学', aliases: ['中南', 'CSU'], city: '长沙', district: '岳麓·岳麓山南' },
  { name: '湖南大学', aliases: ['湖大', 'HNU'], city: '长沙', district: '岳麓·岳麓山' },
  { name: '湖南师范大学', aliases: ['湖师大', 'HUNNU'], city: '长沙', district: '岳麓·岳麓山二里半' },
  { name: '长沙理工大学', aliases: ['长理', 'CSUST'], city: '长沙', district: '天心·云塘 / 金盆岭' },
  { name: '湖南农业大学', aliases: ['湘农', 'HUNAU'], city: '长沙', district: '芙蓉·东湖' },
  { name: '中南林业科技大学', aliases: ['中南林', 'CSUFT'], city: '长沙', district: '天心·韶山南路' },
  { name: '国防科技大学', aliases: ['国防科大', 'NUDT'], city: '长沙', district: '开福·德雅路' },

  // ---------- 重庆 (10) ----------
  { name: '重庆大学', aliases: ['重大', 'CQU'], city: '重庆', district: '沙坪坝 / 高新区·虎溪大学城' },
  { name: '西南大学', aliases: ['西大', 'SWU'], city: '重庆', district: '北碚·天生桥' },
  { name: '西南政法大学', aliases: ['西政', 'SWUPL'], city: '重庆', district: '渝北·宝圣湖 / 沙坪坝' },
  { name: '重庆邮电大学', aliases: ['重邮', 'CQUPT'], city: '重庆', district: '南岸·南山' },
  { name: '重庆交通大学', aliases: ['重交', 'CQJTU'], city: '重庆', district: '南岸·七公里 / 双福' },
  { name: '重庆医科大学', aliases: ['重医', 'CQMU'], city: '重庆', district: '渝中 / 虎溪大学城' },
  { name: '重庆师范大学', aliases: ['重师', 'CQNU'], city: '重庆', district: '高新区·虎溪大学城 / 沙坪坝' },
  { name: '四川美术学院', aliases: ['川美', 'SCFAI'], city: '重庆', district: '高新区·虎溪大学城 / 黄桷坪' },
  { name: '重庆工商大学', aliases: ['重工商', 'CTBU'], city: '重庆', district: '南岸·学府大道' },
  { name: '重庆理工大学', aliases: ['重理工', 'CQUT'], city: '重庆', district: '巴南·花溪' },

  // ---------- 天津 (7) ----------
  { name: '南开大学', aliases: ['南开', 'NKU'], city: '天津', district: '南开·八里台 / 津南·海河教育园' },
  { name: '天津大学', aliases: ['天大', 'TJU'], city: '天津', district: '南开·卫津路 / 津南·海河教育园' },
  { name: '天津医科大学', aliases: ['天医', 'TMU'], city: '天津', district: '和平·气象台路' },
  { name: '河北工业大学', aliases: ['河工大', 'HEBUT'], city: '天津', district: '北辰·双口' },
  { name: '天津师范大学', aliases: ['天师大', 'TJNU'], city: '天津', district: '西青·宾水西道大学城' },
  { name: '天津工业大学', aliases: ['天工大', 'Tiangong'], city: '天津', district: '西青·宾水西道大学城' },
  { name: '天津财经大学', aliases: ['天财', 'TUFE'], city: '天津', district: '河西·珠江道' },

  // ---------- 哈尔滨 (7) ----------
  { name: '哈尔滨工业大学', aliases: ['哈工大', 'HIT'], city: '哈尔滨', district: '南岗·西大直街' },
  { name: '哈尔滨工程大学', aliases: ['哈工程', 'HEU'], city: '哈尔滨', district: '南岗·南通大街' },
  { name: '东北林业大学', aliases: ['东林', 'NEFU'], city: '哈尔滨', district: '香坊·和兴路' },
  { name: '东北农业大学', aliases: ['东农', 'NEAU'], city: '哈尔滨', district: '香坊·长江路' },
  { name: '黑龙江大学', aliases: ['黑大', 'HLJU'], city: '哈尔滨', district: '南岗·学府路' },
  { name: '哈尔滨医科大学', aliases: ['哈医大', 'HMU'], city: '哈尔滨', district: '南岗·保健路' },
  { name: '哈尔滨理工大学', aliases: ['哈理工', 'HUST'], city: '哈尔滨', district: '南岗·学府路' },

  // ---------- 沈阳 & 大连 (10) ----------
  { name: '东北大学', aliases: ['东大', 'NEU'], city: '沈阳', district: '和平·南湖 / 浑南' },
  { name: '辽宁大学', aliases: ['辽大', 'LNU'], city: '沈阳', district: '皇姑·崇山 / 沈北蒲河' },
  { name: '中国医科大学', aliases: ['中国医大', 'CMU'], city: '沈阳', district: '沈北大学城' },
  { name: '沈阳药科大学', aliases: ['沈药', 'SYPU'], city: '沈阳', district: '沈河·文化路 / 本溪' },
  { name: '沈阳农业大学', aliases: ['沈农', 'SYAU'], city: '沈阳', district: '沈河·东陵路' },
  { name: '沈阳建筑大学', aliases: ['沈建', 'SJZU'], city: '沈阳', district: '浑南·浑南东路' },
  { name: '大连理工大学', aliases: ['大工', 'DUT'], city: '大连', district: '甘井子·凌水' },
  { name: '大连海事大学', aliases: ['海事', 'DMU'], city: '大连', district: '甘井子·凌水' },
  { name: '东北财经大学', aliases: ['东财', 'DUFE'], city: '大连', district: '沙河口·黑石礁' },
  { name: '辽宁师范大学', aliases: ['辽师', 'LNNU'], city: '大连', district: '沙河口·黄河路' },

  // ---------- 长春 & 延吉 (4) ----------
  { name: '吉林大学', aliases: ['吉大', 'JLU'], city: '长春', district: '朝阳·前卫南区' },
  { name: '东北师范大学', aliases: ['东北师大', '东师', 'NENU'], city: '长春', district: '南关·人民大街 / 净月' },
  { name: '长春理工大学', aliases: ['长理', 'CUST'], city: '长春', district: '朝阳·卫星路' },
  { name: '延边大学', aliases: ['延大', 'YBU'], city: '延吉', district: '公园路' },

  // ---------- 济南 & 青岛 (8) ----------
  { name: '山东大学', aliases: ['山大', 'SDU'], city: '济南', district: '历城·中心校区 / 兴隆山' },
  { name: '山东师范大学', aliases: ['山师', 'SDNU'], city: '济南', district: '长清大学城 / 历下千佛山' },
  { name: '齐鲁工业大学', aliases: ['齐鲁工大', 'QLU'], city: '济南', district: '长清大学城' },
  { name: '山东财经大学', aliases: ['山财', 'SDUFE'], city: '济南', district: '历下·燕山 / 章丘' },
  { name: '中国海洋大学', aliases: ['海大', 'OUC'], city: '青岛', district: '崂山·松岭路 / 鱼山' },
  { name: '中国石油大学（华东）', aliases: ['石大华东', 'UPC'], city: '青岛', district: '黄岛·唐岛湾' },
  { name: '青岛大学', aliases: ['青大', 'QDU'], city: '青岛', district: '崂山·浮山' },
  { name: '青岛科技大学', aliases: ['青科大', 'QUST'], city: '青岛', district: '崂山·松岭路' },

  // ---------- 苏州 & 江苏其他城市 (8) ----------
  { name: '苏州大学', aliases: ['苏大', 'SUDA'], city: '苏州', district: '姑苏·天赐庄 / 独墅湖高教区' },
  { name: '西交利物浦大学', aliases: ['西浦', 'XJTLU'], city: '苏州', district: '工业园区·独墅湖高教区' },
  { name: '苏州科技大学', aliases: ['苏科大', 'USTS'], city: '苏州', district: '虎丘·石湖' },
  { name: '江南大学', aliases: ['江大', 'JNU'], city: '无锡', district: '滨湖·蠡湖大道' },
  { name: '中国矿业大学', aliases: ['矿大', 'CUMT'], city: '徐州', district: '铜山·南湖' },
  { name: '江苏大学', aliases: ['江大', 'UJS'], city: '镇江', district: '京口·学府路' },
  { name: '扬州大学', aliases: ['扬大', 'YZU'], city: '扬州', district: '邗江·瘦西湖 / 扬子津' },
  { name: '常州大学', aliases: ['常大', 'CCZU'], city: '常州', district: '武进大学城' },

  // ---------- 合肥 (5) ----------
  { name: '中国科学技术大学', aliases: ['中科大', '科大', 'USTC'], city: '合肥', district: '蜀山·金寨路 / 高新' },
  { name: '合肥工业大学', aliases: ['合工大', 'HFUT'], city: '合肥', district: '包河·屯溪路 / 翡翠湖' },
  { name: '安徽大学', aliases: ['安大', 'AHU'], city: '合肥', district: '蜀山·磬苑 / 龙河' },
  { name: '安徽医科大学', aliases: ['安医大', 'AHMU'], city: '合肥', district: '蜀山·梅山路' },
  { name: '安徽农业大学', aliases: ['安农大', 'AHAU'], city: '合肥', district: '蜀山·长江西路' },

  // ---------- 厦门 & 福州 & 泉州 (6) ----------
  { name: '厦门大学', aliases: ['厦大', 'XMU'], city: '厦门', district: '思明·演武 / 翔安' },
  { name: '集美大学', aliases: ['集大', 'JMU'], city: '厦门', district: '集美·集美学村' },
  { name: '福州大学', aliases: ['福大', 'FZU'], city: '福州', district: '闽侯·旗山大学城' },
  { name: '福建师范大学', aliases: ['福师大', 'FJNU'], city: '福州', district: '闽侯·旗山大学城' },
  { name: '福建农林大学', aliases: ['福农', 'FAFU'], city: '福州', district: '仓山·金山' },
  { name: '华侨大学', aliases: ['华大', 'HQU'], city: '泉州', district: '丰泽 / 厦门集美' },

  // ---------- 深圳 & 珠海 & 汕头 (8) ----------
  { name: '南方科技大学', aliases: ['南科大', 'SUSTech'], city: '深圳', district: '南山·西丽大学城' },
  { name: '深圳大学', aliases: ['深大', 'SZU'], city: '深圳', district: '南山·粤海 / 丽湖' },
  { name: '哈尔滨工业大学（深圳）', aliases: ['哈工大深圳', 'HITSZ'], city: '深圳', district: '南山·西丽大学城' },
  { name: '香港中文大学（深圳）', aliases: ['港中深', 'CUHKSZ'], city: '深圳', district: '龙岗·大运中心' },
  { name: '深圳技术大学', aliases: ['深技大', 'SZTU'], city: '深圳', district: '坪山·石井' },
  { name: '深圳北理莫斯科大学', aliases: ['深北莫', 'SMBU'], city: '深圳', district: '龙岗·大运中心' },
  { name: '北京师范大学-香港浸会大学联合国际学院', aliases: ['北师港浸大', 'UIC'], city: '珠海', district: '高新区·唐家湾大学城' },
  { name: '汕头大学', aliases: ['汕大', 'STU'], city: '汕头', district: '金平·大学路' },

  // ---------- 郑州 & 开封 (5) ----------
  { name: '郑州大学', aliases: ['郑大', 'ZZU'], city: '郑州', district: '高新区·科学大道' },
  { name: '河南农业大学', aliases: ['河农', 'HENAU'], city: '郑州', district: '郑东新区·龙子湖高校园' },
  { name: '河南工业大学', aliases: ['河工大', 'HAUT'], city: '郑州', district: '高新区·莲花街' },
  { name: '华北水利水电大学', aliases: ['华水', 'NCWU'], city: '郑州', district: '郑东新区·龙子湖高校园' },
  { name: '河南大学', aliases: ['河大', 'HENU'], city: '开封', district: '顺河·明伦 / 郑州龙子湖' },

  // ---------- 昆明 (5) ----------
  { name: '云南大学', aliases: ['云大', 'YNU'], city: '昆明', district: '呈贡大学城 / 五华翠湖' },
  { name: '昆明理工大学', aliases: ['昆工', 'KMUST'], city: '昆明', district: '呈贡大学城 / 莲华' },
  { name: '云南师范大学', aliases: ['云师大', 'YNNU'], city: '昆明', district: '呈贡大学城' },
  { name: '云南民族大学', aliases: ['云民大', 'YMU'], city: '昆明', district: '呈贡大学城' },
  { name: '昆明医科大学', aliases: ['昆医', 'KMMU'], city: '昆明', district: '呈贡大学城' },

  // ---------- 兰州 (4) ----------
  { name: '兰州大学', aliases: ['兰大', 'LZU'], city: '兰州', district: '城关·天水南路 / 榆中' },
  { name: '西北师范大学', aliases: ['西北师大', 'NWNU'], city: '兰州', district: '安宁高教区' },
  { name: '兰州理工大学', aliases: ['兰理工', 'LUT'], city: '兰州', district: '七里河·兰工坪' },
  { name: '兰州交通大学', aliases: ['兰交大', 'LZJTU'], city: '兰州', district: '安宁高教区' },

  // ---------- 南昌 (4) ----------
  { name: '南昌大学', aliases: ['昌大', 'NCU'], city: '南昌', district: '红谷滩·前湖大学城' },
  { name: '江西财经大学', aliases: ['江财', 'JUFE'], city: '南昌', district: '青山湖·蛟桥园' },
  { name: '江西师范大学', aliases: ['江师大', 'JXNU'], city: '南昌', district: '南昌县·瑶湖高校区' },
  { name: '南昌航空大学', aliases: ['昌航', 'NCHU'], city: '南昌', district: '红谷滩·前湖大学城' },

  // ---------- 贵阳 (3) ----------
  { name: '贵州大学', aliases: ['贵大', 'GZU'], city: '贵阳', district: '花溪大学城' },
  { name: '贵州师范大学', aliases: ['贵师大', 'GZNU'], city: '贵阳', district: '花溪大学城' },
  { name: '贵州医科大学', aliases: ['贵医', 'GMU'], city: '贵阳', district: '花溪大学城' },

  // ---------- 南宁 & 桂林 (5) ----------
  { name: '广西大学', aliases: ['西大', 'GXU'], city: '南宁', district: '西乡塘·大学东路' },
  { name: '广西医科大学', aliases: ['广医', 'GXMU'], city: '南宁', district: '青秀·双拥路' },
  { name: '广西民族大学', aliases: ['广民大', 'GXMZU'], city: '南宁', district: '西乡塘·相思湖' },
  { name: '广西师范大学', aliases: ['广师大', 'GXNU'], city: '桂林', district: '七星·育才 / 雁山' },
  { name: '桂林电子科技大学', aliases: ['桂电', 'GUET'], city: '桂林', district: '七星·金鸡岭 / 花江' },

  // ---------- 太原 (4) ----------
  { name: '太原理工大学', aliases: ['太理', 'TYUT'], city: '太原', district: '万柏林·迎西 / 明向' },
  { name: '山西大学', aliases: ['山大', 'SXU'], city: '太原', district: '小店·坞城 / 东山' },
  { name: '中北大学', aliases: ['中北', 'NUC'], city: '太原', district: '尖草坪·上兰' },
  { name: '山西财经大学', aliases: ['山财', 'SXUFE'], city: '太原', district: '小店·坞城' },

  // ---------- 石家庄 & 保定 & 秦皇岛 (5) ----------
  { name: '河北师范大学', aliases: ['河师大', 'HEBTU'], city: '石家庄', district: '裕华·南二环' },
  { name: '河北医科大学', aliases: ['河医', 'HEBMU'], city: '石家庄', district: '长安·中山东路' },
  { name: '石家庄铁道大学', aliases: ['石铁大', 'STDU'], city: '石家庄', district: '长安·北二环' },
  { name: '河北大学', aliases: ['河大', 'HBU'], city: '保定', district: '莲池·五四东路' },
  { name: '燕山大学', aliases: ['燕大', 'YSU'], city: '秦皇岛', district: '海港·河北大街' },

  // ---------- 呼和浩特 (3) ----------
  { name: '内蒙古大学', aliases: ['内大', 'IMU'], city: '呼和浩特', district: '赛罕·大学西路' },
  { name: '内蒙古工业大学', aliases: ['内工大', 'IMUT'], city: '呼和浩特', district: '新城·爱民街' },
  { name: '内蒙古师范大学', aliases: ['内师大', 'IMNU'], city: '呼和浩特', district: '赛罕·昭乌达路' },

  // ---------- 乌鲁木齐 (3) ----------
  { name: '新疆大学', aliases: ['新大', 'XJU'], city: '乌鲁木齐', district: '天山·胜利路 / 博达' },
  { name: '新疆医科大学', aliases: ['新医大', 'XJMU'], city: '乌鲁木齐', district: '新市区·雪莲山' },
  { name: '新疆师范大学', aliases: ['新师大', 'XJNU'], city: '乌鲁木齐', district: '水磨沟·温泉' },

  // ---------- 海口 (3) ----------
  { name: '海南大学', aliases: ['海大', 'HNU'], city: '海口', district: '美兰·海甸岛' },
  { name: '海南师范大学', aliases: ['海师', 'HNNU'], city: '海口', district: '琼山·龙昆南' },
  { name: '海南医科大学', aliases: ['海医', 'HNMU'], city: '海口', district: '龙华·城西' },

  // ---------- 宁波 & 温州 (5) ----------
  { name: '宁波大学', aliases: ['宁大', 'NBU'], city: '宁波', district: '江北·风华路高教园' },
  { name: '宁波诺丁汉大学', aliases: ['宁诺', 'UNNC'], city: '宁波', district: '鄞州高教园区' },
  { name: '浙大宁波理工学院', aliases: ['浙大宁理', 'NBT'], city: '宁波', district: '鄞州高教园区' },
  { name: '温州医科大学', aliases: ['温医大', 'WMU'], city: '温州', district: '瓯海·茶山高教园' },
  { name: '温州大学', aliases: ['温大', 'WZU'], city: '温州', district: '瓯海·茶山高教园' },

  // ---------- 银川 / 西宁 / 拉萨 / 湘潭 / 绵阳 (5) ----------
  { name: '宁夏大学', aliases: ['宁大', 'NXU'], city: '银川', district: '西夏·贺兰山西路' },
  { name: '青海大学', aliases: ['青大', 'QHU'], city: '西宁', district: '城北·宁大路' },
  { name: '西藏大学', aliases: ['藏大', 'UTibet'], city: '拉萨', district: '城关·纳金' },
  { name: '湘潭大学', aliases: ['湘大', 'XTU'], city: '湘潭', district: '雨湖·羊牯塘' },
  { name: '西南科技大学', aliases: ['西南科大', 'SWUST'], city: '绵阳', district: '涪城·青义' }
];

function scoreCampus(entry: CampusEntry, q: string): number {
  const nameLower = entry.name.toLowerCase();
  const aliasesLower = entry.aliases.map((a) => a.toLowerCase());
  const cityLower = entry.city.toLowerCase();
  const districtLower = entry.district.toLowerCase();

  // 精确全称或简称匹配最高优先级
  if (nameLower === q || aliasesLower.includes(q)) {
    return 100;
  }
  // 名称前缀、简称前缀、或精确城市匹配同属高优先级，同分保持词典内热点顺位
  if (
    nameLower.startsWith(q) ||
    aliasesLower.some((a) => a.startsWith(q)) ||
    cityLower === q
  ) {
    return 80;
  }
  if (cityLower.startsWith(q)) {
    return 70;
  }
  if (nameLower.includes(q) || aliasesLower.some((a) => a.includes(q))) {
    return 60;
  }
  if (districtLower.includes(q)) {
    return 45;
  }
  if (cityLower.includes(q)) {
    return 40;
  }
  return 0;
}

/** 检索高校：大小写不敏感匹配 name/aliases/city/district，优先精确简称与前缀 */
export function searchCampuses(query: string, limit = 8): CampusEntry[] {
  if (limit <= 0) return [];
  const q = (query || '').trim().toLowerCase();
  if (!q) {
    return CAMPUS_DICT.slice(0, limit);
  }
  const scored: { entry: CampusEntry; score: number; idx: number }[] = [];
  for (let i = 0; i < CAMPUS_DICT.length; i++) {
    const entry = CAMPUS_DICT[i];
    const score = scoreCampus(entry, q);
    if (score > 0) {
      scored.push({ entry, score, idx: i });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((item) => item.entry);
}

/** 按学校全称（或精确简称兜底）查找高校词条 */
export function findCampusByName(name: string): CampusEntry | null {
  const clean = (name || '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const byName = CAMPUS_DICT.find(
    (entry) => entry.name === clean || entry.name.toLowerCase() === lower
  );
  if (byName) return byName;
  const byAlias = CAMPUS_DICT.find((entry) =>
    entry.aliases.some((alias) => alias.toLowerCase() === lower)
  );
  return byAlias || null;
}

/** 对外高校展示格式化：隐藏全称时脱敏为「{city}高校」 */
export function formatSchoolDisplay(
  university?: string,
  homeCity?: string,
  hideSchoolFull?: boolean
): string {
  const cleanUni = (university || '').trim();
  if (!cleanUni) return '';
  if (hideSchoolFull) {
    const cleanCity = (homeCity || '').trim();
    return `${cleanCity || '同城'}高校`;
  }
  return cleanUni;
}
