/** 直辖市：省级与市级为同一级，解析时「市」字段回填为直辖市自身 */
const MUNICIPALITY_RE = /^(?:北京|上海|天津|重庆)市?$/

/** 省名简称 → 全称（地址里常省略「省」字） */
const PROVINCE_SHORT: Record<string, string> = {
  河北: '河北省',
  山西: '山西省',
  辽宁: '辽宁省',
  吉林: '吉林省',
  黑龙江: '黑龙江省',
  江苏: '江苏省',
  浙江: '浙江省',
  安徽: '安徽省',
  福建: '福建省',
  江西: '江西省',
  山东: '山东省',
  河南: '河南省',
  湖北: '湖北省',
  湖南: '湖南省',
  广东: '广东省',
  海南: '海南省',
  四川: '四川省',
  贵州: '贵州省',
  云南: '云南省',
  陕西: '陕西省',
  甘肃: '甘肃省',
  青海: '青海省',
  台湾: '台湾省',
  内蒙古: '内蒙古自治区',
  广西: '广西壮族自治区',
  西藏: '西藏自治区',
  宁夏: '宁夏回族自治区',
  新疆: '新疆维吾尔自治区',
  北京: '北京市',
  上海: '上海市',
  天津: '天津市',
  重庆: '重庆市',
  香港: '香港特别行政区',
  澳门: '澳门特别行政区',
}

/** 省份全称（含后缀），用于任意顺序的整段识别 */
const PROVINCE_FULL: string[] = [
  '北京市',
  '天津市',
  '上海市',
  '重庆市',
  '河北省',
  '山西省',
  '辽宁省',
  '吉林省',
  '黑龙江省',
  '江苏省',
  '浙江省',
  '安徽省',
  '福建省',
  '江西省',
  '山东省',
  '河南省',
  '湖北省',
  '湖南省',
  '广东省',
  '海南省',
  '四川省',
  '贵州省',
  '云南省',
  '陕西省',
  '甘肃省',
  '青海省',
  '台湾省',
  '内蒙古自治区',
  '广西壮族自治区',
  '西藏自治区',
  '宁夏回族自治区',
  '新疆维吾尔自治区',
  '香港特别行政区',
  '澳门特别行政区',
]

/** 常见城市 → 所属省份（地址常省略「市」和「省」，如「杭州下沙…」） */
const CITY_PROVINCE: Record<string, string> = {
  石家庄: '河北省',
  唐山: '河北省',
  秦皇岛: '河北省',
  邯郸: '河北省',
  邢台: '河北省',
  保定: '河北省',
  张家口: '河北省',
  承德: '河北省',
  沧州: '河北省',
  廊坊: '河北省',
  衡水: '河北省',
  太原: '山西省',
  大同: '山西省',
  长治: '山西省',
  呼和浩特: '内蒙古自治区',
  包头: '内蒙古自治区',
  沈阳: '辽宁省',
  大连: '辽宁省',
  鞍山: '辽宁省',
  长春: '吉林省',
  吉林: '吉林省',
  哈尔滨: '黑龙江省',
  齐齐哈尔: '黑龙江省',
  南京: '江苏省',
  苏州: '江苏省',
  无锡: '江苏省',
  常州: '江苏省',
  南通: '江苏省',
  扬州: '江苏省',
  徐州: '江苏省',
  盐城: '江苏省',
  泰州: '江苏省',
  镇江: '江苏省',
  连云港: '江苏省',
  淮安: '江苏省',
  宿迁: '江苏省',
  杭州: '浙江省',
  宁波: '浙江省',
  温州: '浙江省',
  嘉兴: '浙江省',
  湖州: '浙江省',
  绍兴: '浙江省',
  金华: '浙江省',
  衢州: '浙江省',
  舟山: '浙江省',
  台州: '浙江省',
  丽水: '浙江省',
  义乌: '浙江省',
  合肥: '安徽省',
  芜湖: '安徽省',
  福州: '福建省',
  厦门: '福建省',
  泉州: '福建省',
  南昌: '江西省',
  赣州: '江西省',
  济南: '山东省',
  青岛: '山东省',
  烟台: '山东省',
  潍坊: '山东省',
  临沂: '山东省',
  郑州: '河南省',
  洛阳: '河南省',
  武汉: '湖北省',
  宜昌: '湖北省',
  长沙: '湖南省',
  广州: '广东省',
  深圳: '广东省',
  东莞: '广东省',
  佛山: '广东省',
  珠海: '广东省',
  惠州: '广东省',
  中山: '广东省',
  汕头: '广东省',
  南宁: '广西壮族自治区',
  桂林: '广西壮族自治区',
  海口: '海南省',
  三亚: '海南省',
  成都: '四川省',
  绵阳: '四川省',
  贵阳: '贵州省',
  昆明: '云南省',
  拉萨: '西藏自治区',
  西安: '陕西省',
  兰州: '甘肃省',
  西宁: '青海省',
  银川: '宁夏回族自治区',
  乌鲁木齐: '新疆维吾尔自治区',
}
const CITY_KEYS = Object.keys(CITY_PROVINCE).sort((a, b) => b.length - a.length)
const PROVINCE_KEYS = Object.keys(PROVINCE_SHORT).sort(
  (a, b) => b.length - a.length
)
const PROVINCE_FULL_SORTED = [...PROVINCE_FULL].sort(
  (a, b) => b.length - a.length
)

/** 常见地址词/园区词/楼盘品牌，本身不是人名 */
const PLACE_ONLY_WORDS = [
  '解放',
  '经济',
  '高新',
  '高新技术',
  '经济技术',
  '技术',
  '开发',
  '工业',
  '产业',
  '科技',
  '保税',
  '自贸',
  '示范',
  '合作',
  '旅游',
  '生态',
  '农业',
  '临港',
  '临空',
  '航空',
  '物流',
  '商贸',
  '商务',
  '文化',
  '教育',
  '医疗',
  '卫生',
  '金融',
  '信息',
  '软件',
  '服务',
  '城南',
  '城北',
  '城东',
  '城西',
  '新城',
  '老城',
  '郊区',
  '城区',
  '矿区',
  '林区',
  '牧区',
  '特区',
  '万科',
  '恒大',
  '碧桂园',
  '保利',
  '龙湖',
  '绿城',
  '华润',
  '万达',
  '融创',
  '中海',
  '金地',
  '招商',
  '雅居乐',
  '世茂',
  '远洋',
  '建发',
  '海创园',
  '科技园',
  '工业园',
  '产业园',
  '创业园',
  '软件园',
  '物流园',
  '解放碑',
]
const PLACE_ONLY_RE = new RegExp(`^(?:${PLACE_ONLY_WORDS.join('|')})`)

/** 楼盘品牌单独成词时视为地址噪声，不拼进详址也不当作姓名 */
const ESTATE_NOISE_RE =
  /^(?:万科|恒大|碧桂园|保利|龙湖|绿城|华润|万达|融创|中海|金地|招商|雅居乐|世茂|远洋|建发)$/

const ADMIN_PREFIXES = [
  ...new Set([...PROVINCE_KEYS, ...CITY_KEYS]),
].sort((a, b) => b.length - a.length)

/** 是否像人名：1-4 字中文/字母，且不像地址楼盘词或行政区划名 */
export function isLikelyName(s: string): boolean {
  if (!s || s.length < 1 || s.length > 4) return false
  if (!/^[一-龥A-Za-z]+$/.test(s)) return false
  // 字段标签 / 常见称谓不算人名
  if (
    /^(?:收货人|收件人|联系人|姓名|电话|手机|手机号|手机号码|联系电话|地址|详细地址|收货地址|收件地址|号码|备注|先生|女士|小姐|老师|师傅|经理|老板|同学)$/.test(
      s
    )
  ) {
    return false
  }
  // 省/市/区县名称、地址词与园区词不能作为姓名
  if (
    ADMIN_PREFIXES.some((p) => s.startsWith(p)) ||
    PLACE_ONLY_RE.test(s)
  ) {
    return false
  }
  // 「北京市 朝阳区 …」这类无手机号的地址，开头的行政区划名不能被当成收件人
  if (
    MUNICIPALITY_RE.test(s) ||
    /(?:省|市|区|县|旗|盟|州|自治区|自治州|地区)$/.test(s)
  ) {
    return false
  }
  if (
    /幢|号|室|单元|楼层|栋|路|街|巷|小区|大厦|广场|花园|公寓|别墅|大楼|大院|新村|名邸|公馆|大道|大街|华都|华城|华府|华庭|豪园|雅苑|佳苑|名苑|花苑|花城|水岸|半岛|港湾|中心|国际|中学|小学|大学|学院|学校|幼儿园|附中|附小|医院|诊所|公司|集团|工厂|银行|酒店|宾馆|旅馆|民宿|超市|商场|商店|市场|车站|机场|公园|景区|管委会|委员会|办事处|派出所|政府|法院|检察院|社区|物业/.test(
      s
    )
  ) {
    return false
  }
  // 以楼盘/地标常见字结尾 → 多半是地名而不是姓名
  if (
    s.length >= 2 &&
    /[都城府湾园庄邸阁轩苑居寓村坊台堡堂庐舍碑塔寺庙宫陵桥]$/.test(s)
  )
    return false
  return true
}

export interface ParsedAddress {
  receiverName: string
  receiverPhone: string
  province: string
  city: string
  district: string
  address: string
}

const COMMON_SURNAME_RE =
  /^[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵汪祁毛米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万卢莫经房裘缪干解应宗丁宣邓郁单杭洪包诸左石崔吉龚程邢裴陆荣翁荀羊惠甄曲家封芮储靳松井段富巫乌焦巴牧山谷车侯全班仰秋仲伊宫宁仇栾甘厉戎祖武符刘景詹束龙叶幸司韶黎薄印宿白怀蒲台鄂索咸赖卓蔺屠蒙池乔阴胥苍双闻莘党翟谭贡劳姬申扶堵冉宰郦雍桑桂濮牛寿通边扈燕冀浦尚农温别庄晏柴瞿阎充慕连茹习艾鱼容向古易慎戈廖庾终居衡步都耿满弘匡国文寇广禄东欧沃利蔚越隆师巩聂晁融冷辛简饶空曾沙养鞠丰巢关查后荆红游权盖益桓]/

const COMPOUND_SURNAME_RE =
  /^(?:欧阳|太史|端木|上官|司马|东方|独孤|南宫|万俟|闻人|夏侯|诸葛|尉迟|公羊|赫连|澹台|皇甫|宗政|濮阳|公冶|太叔|申屠|公孙|慕容|仲孙|钟离|长孙|宇文|司徒|鲜于|司空|闾丘|子车|亓官|司寇|巫马|公西|颛孙|壤驷|公良|漆雕|乐正|宰父|谷梁|拓跋|夹谷|轩辕|令狐|段干|百里|呼延|东郭|南门|羊舌|微生|公户|公玉|公仪|梁丘|公仲|公上|公门|公山|公坚|左丘|公伯|西门|公祖|第五|公乘|贯丘|公皙|南荣|东里|东宫|仲长|子书|子桑|即墨|达奚|褚师)/

/** 开发区/园区等复合地名，避免把「经济/高新」剥成姓名 */
const ZONE_NAME_RE =
  /(?:(?:高新技术|经济技术|经济|高新|技术|工业|产业|科技|保税|自贸|示范|合作|旅游|生态|农业|临港|临空|航空|物流|商贸|商务|文化|教育|医疗|卫生|金融|信息|软件|服务|开发)*)(?:开发区|园区|新区|保税区|自贸区|示范区|合作区|工业区|科技园|产业园|创业园|物流园)/

/** 区县尾部是否形如完整行政区（区/市等不接受单字词干，县允许单字） */
function isPlausibleDistrictTail(tail: string): boolean {
  const m = tail.match(/^(.+?)(自治县|自治旗|区|县|旗|市)$/)
  if (!m) return false
  const stem = m[1]
  const suffix = m[2]
  if (!stem || /[省市区县旗]/.test(stem)) return false
  if (stem.length === 1) {
    if (suffix === '县') return true
    if (suffix === '区') return /^[东西南北矿郊城新林牧特战]$/.test(stem)
    return false
  }
  return true
}

/** 姓名候选：除像人名外，还要求常见姓氏（或复姓）并且不是行政区/地址词 */
function isPlausiblePersonName(s: string): boolean {
  if (!isLikelyName(s)) return false
  if (!/^[一-龥]+$/.test(s)) return /^[A-Za-z]{2,4}$/.test(s)
  if (!COMMON_SURNAME_RE.test(s[0]) && !COMPOUND_SURNAME_RE.test(s)) {
    return false
  }
  return true
}

/** 姓名候选质量：多字完整姓名、复姓优先，单字降权 */
function nameQualityScore(s: string): number {
  if (!/^[一-龥]+$/.test(s)) return s.length >= 2 ? 2 : -4
  let score =
    s.length === 1 ? -2 : s.length === 2 ? 4 : s.length === 3 ? 8 : 12
  if (COMPOUND_SURNAME_RE.test(s)) score += 4
  if (COMMON_SURNAME_RE.test(s[0])) score += 1
  return score
}

function zoneStartIndex(cand: string): number {
  const m = cand.match(ZONE_NAME_RE)
  return m?.index ?? -1
}

/** 姓名粘在区县前（张三西湖区）：从完整边界评分，且不拆开发区/完整区名 */
function stripNameBeforeDistrict(cand: string): {
  cand: string
  cut: number
  name: string
} {
  if (cand.length < 4) return { cand, cut: 0, name: '' }
  const zoneStart = zoneStartIndex(cand)
  const maxCut = zoneStart >= 0 ? zoneStart : cand.length
  for (const nlen of [4, 3, 2]) {
    if (nlen > maxCut || cand.length - nlen < 2) continue
    const head = cand.slice(0, nlen)
    const tail = cand.slice(nlen)
    if (!isPlausiblePersonName(head)) continue
    if (!isPlausibleDistrictTail(tail)) continue
    // 避免把「浦东新区」等完整区名拆出两字姓名；单字县是唯一允许的两字尾部
    if (tail.length < 3 && !tail.endsWith('县')) continue
    return { cand: tail, cut: nlen, name: head }
  }
  return { cand, cut: 0, name: '' }
}
/** 去掉「收货人：」「电话：」「地址：」等字段标签 */
function stripLabels(s: string): string {
  return s
    .replace(
      /(?:收货人|收件人|联系人|客户姓名|收货姓名|收件姓名|姓名)\s*[:：]?\s*/g,
      ' '
    )
    .replace(
      /(?:联系电话|手机号码|手机号|电话号码|手机|电话)\s*[:：]?\s*/g,
      ' '
    )
    .replace(/(?:详细地址|收货地址|收件地址|地址)\s*[:：]?\s*/g, ' ')
}

/** 把匹配到的片段替换为空格，保留前后文间隙避免粘连 */
function cutSpan(text: string, index: number, len: number): string {
  return `${text.slice(0, index)} ${text.slice(index + len)}`.replace(
    /\s+/g,
    ' '
  )
}

/** 省/市/区/街道等行政区或详细地址的开头特征（用于判断姓名截断点） */
function addressStartScore(s: string): number {
  const t = s.replace(/^\s+/, '')
  if (!t) return -1
  // 以行政区后缀/门牌字开头，说明前一个字被切碎了，不是完整地址起点
  if (/^[省市区县旗路街巷弄号幢栋楼室]/.test(t)) return -1
  // 数字开头（门牌号 / 楼栋）
  if (/^\d/.test(t)) return 10
  // 已知省份 / 城市
  if (
    PROVINCE_FULL_SORTED.some((p) => t.startsWith(p)) ||
    CITY_KEYS.some((c) => t.startsWith(c)) ||
    PROVINCE_KEYS.some((p) => !CITY_PROVINCE[p] && t.startsWith(p))
  ) {
    return 10
  }
  // 道路 + 门牌（文三路100号 / 学正街809号）
  const road = t.match(/^([一-龥]{1,5}?)(?:路|大街|大道|街|巷|弄)/)
  if (road) {
    const nameLen = road[1].length
    const rest = t.slice(road[0].length)
    if (nameLen < 2) return -1
    if (!/^[\d甲乙丙一二三四五六七八九十]/.test(rest)) return 0
    // 两个字的道路名最常见（文三路、学正街），优先
    return nameLen === 2 ? 10 : nameLen === 3 ? 8 : 5
  }
  // 小区 / 大厦 / 村 等
  if (
    /^[一-龥]{1,6}?(?:小区|花园|公寓|大厦|广场|新村|社区|村|镇|乡|中学|小学|大学|学院|学校|医院|公司|酒店|宾馆|超市|商场|车站|机场|公园|景区|开发区|工业园|产业园)/.test(
      t
    )
  ) {
    return 6
  }
  // 区/县/旗 开头（内部不能再夹带省/市/区等残片）
  const dist = t.match(/^([一-龥]{2,7}?)(?:区|县|旗)/)
  if (dist && !/[省市区县旗]/.test(dist[1])) return 5
  return 0
}

/** 截断姓名后，前文结尾是否像地址/机构的结束（用于「地址+姓名」无分隔场景） */
function looksLikeAddressEnd(s: string): boolean {
  const t = s.replace(/\s+$/, '')
  if (!t) return true
  return /(?:省|市|区|县|旗|路|街|巷|弄|号|幢|栋|院|室|楼|单元|层|小区|大厦|广场|花园|公寓|别墅|新村|村|镇|乡|中学|小学|大学|学院|学校|医院|公司|集团|工厂|银行|酒店|宾馆|超市|商场|商店|市场|车站|机场|公园|景区|开发区|社区|园|苑|城|府|湾|\d)$/.test(
    t
  )
}

/** 姓名候选不能以地址标记/数字开头，避免把「号张三」误当姓名 */
function nameBoundaryOk(s: string): boolean {
  return !/^[\d０-９号幢栋室楼层路街巷弄道省市县区镇村甲乙丙]/.test(s)
}

/**
 * 手机号紧邻位置提取姓名：后接姓名或前接姓名。
 * 关键是用「姓名后面紧跟省/市/区/街道」或「姓名前面是地址结尾」来定长，
 * 避免无标点无空格时把后面地址的第一个字吞进姓名（如「钱斌丽杭」）。
 */
function pickNameByPhone(
  beforeRaw: string,
  afterRaw: string
): { name: string; from: 'before' | 'after' } | null {
  // 1. 手机号前：取结尾 1-4 字
  const before = beforeRaw.replace(/\s+$/, '')
  if (before) {
    for (const len of [2, 3, 4, 1]) {
      if (before.length < len) continue
      const cand = before.slice(before.length - len)
      if (!nameBoundaryOk(cand) || !isLikelyName(cand)) continue
      const left = before.slice(0, before.length - len)
      if (looksLikeAddressEnd(left)) return { name: cand, from: 'before' }
    }
  }
  // 2. 手机号后：取开头 1-4 字；按「姓名质量 + 后文像地址」评分取最优，
  //    避免 2 字候选截断 3/4 字姓名；单字中文、省/市名片段、非常用姓宁可留空
  const after = afterRaw.replace(/^\s+/, '')
  if (after) {
    let best: { cand: string; total: number } | null = null
    for (const len of [4, 3, 2, 1]) {
      if (after.length < len) continue
      const cand = after.slice(0, len)
      if (!isLikelyName(cand)) continue
      // 单字中文姓名过于不确定：后文非空时留空让用户填写
      if (/^[一-龥]$/.test(cand) && after.length > len) continue
      // 候选是已知省/市名片段（如「浙」→浙江、「张」→张家口）→ 不是姓名
      if (
        ADMIN_PREFIXES.some((p) => p.startsWith(cand) && p.length > cand.length)
      )
        continue
      if (!isPlausiblePersonName(cand)) continue
      const right = after.slice(len)
      if (right && addressStartScore(right) <= 0) continue
      // 后文「像地址起点」是主要判据（切分点完整、未粘入路名/城市名），
      // 姓名质量仅作次要加成；打平时倾向更早（更长）的候选
      const total = addressStartScore(right) * 2 + nameQualityScore(cand)
      if (!best || total > best.total) best = { cand, total }
    }
    if (best) return { name: best.cand, from: 'after' }
  }
  return null
}

/** 从空格分隔的碎片里切出姓名（无手机号相邻或前面没识别到时兜底） */
function pickNameFromRest(rest: string): { name: string; rest: string } {
  const tokens = rest
    .split(/\s+/)
    .filter(Boolean)
    // 楼盘品牌单独成词（「万科」「恒大」）是地址噪声：不拼进详址也不当姓名
    .filter((t) => !ESTATE_NOISE_RE.test(t))
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    // 整段就是姓名
    if (tok.length <= 4 && isLikelyName(tok)) {
      tokens.splice(i, 1)
      return { name: tok, rest: tokens.join(' ') }
    }
    // 姓名粘在地址开头：张三文三路100号。单字中文前缀太不确定，且须带
    // 常见姓氏/复姓，避免把「解放/海创/文一」等路名或园区名前缀当姓名
    let bestPrefix: { name: string; score: number } | null = null
    for (const len of [2, 3, 4]) {
      if (tok.length <= len) continue
      const cand = tok.slice(0, len)
      if (!nameBoundaryOk(cand) || !isPlausiblePersonName(cand)) continue
      const left = tok.slice(len)
      const score = addressStartScore(left)
      if (score > 0 && (!bestPrefix || score > bestPrefix.score)) {
        bestPrefix = { name: cand, score }
      }
    }
    if (bestPrefix && bestPrefix.score > 0) {
      tokens[i] = tok.slice(bestPrefix.name.length)
      return { name: bestPrefix.name, rest: tokens.join(' ') }
    }
    // 姓名粘在地址结尾：学正街809号文海中学钱斌丽
    for (const len of [4, 3, 2, 1]) {
      if (tok.length <= len) continue
      const cand = tok.slice(tok.length - len)
      if (!nameBoundaryOk(cand) || !isLikelyName(cand)) continue
      if (len >= 2 && !isPlausiblePersonName(cand)) continue
      const left = tok.slice(0, tok.length - len)
      if (looksLikeAddressEnd(left)) {
        tokens[i] = left
        return { name: cand, rest: tokens.join(' ') }
      }
    }
  }
  return { name: '', rest: tokens.join(' ') }
}

/** 粘贴整段地址自动识别：姓名 / 手机号 / 省市区 / 详细地址 */
export function parseAddress(raw: string): ParsedAddress {
  // 归一化：去字段标签、分隔符→空格，压缩空白（含换行）
  let text = stripLabels(raw)
    .replace(/[，,；;、\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 1. 手机号（允许内部空格/横线，如 158 6165 2126）
  const phoneM = text.match(/(?<!\d)1[3-9](?:[\s-]?\d){9}(?!\d)/)
  let phone = ''
  let name = ''
  if (phoneM) {
    phone = phoneM[0].replace(/[\s-]/g, '')
    const start = phoneM.index!
    const end = start + phoneM[0].length
    const beforeRaw = text.slice(0, start)
    const afterRaw = text.slice(end)
    const picked = pickNameByPhone(beforeRaw, afterRaw)
    if (picked) {
      name = picked.name
      if (picked.from === 'before') {
        const b = beforeRaw.replace(/\s+$/, '')
        text = `${b.slice(0, b.length - name.length)} ${afterRaw}`
      } else {
        const a = afterRaw.replace(/^\s+/, '')
        text = `${beforeRaw} ${a.slice(name.length)}`
      }
    } else {
      text = `${beforeRaw} ${afterRaw}`
    }
    text = text.replace(/\s+/g, ' ').trim()
  }

  // 2. 省份（任意位置；全称优先，其次简称）
  let province = ''
  let provIdx = -1
  let provLen = 0
  for (const full of PROVINCE_FULL_SORTED) {
    const idx = text.indexOf(full)
    if (idx >= 0 && (provIdx < 0 || idx < provIdx)) {
      provIdx = idx
      provLen = full.length
      province = full
    }
  }
  if (!province) {
    for (const short of PROVINCE_KEYS) {
      const idx = text.indexOf(short)
      if (idx < 0) continue
      if (provIdx >= 0 && idx >= provIdx) continue
      const after = text.slice(idx + short.length)
      const next = after[0] ?? ''
      const isMuni = /^(?:北京|上海|天津|重庆)$/.test(short)
      // 省简称后面紧跟「市/区/县/路…」时多为道路/城市名（如 吉林市、北京路）
      if (/^[省市区县路街巷弄号幢栋楼室]/.test(next)) continue
      if (isMuni) {
        province = PROVINCE_SHORT[short]
      } else {
        const restAfter = after.replace(/^\s+/, '')
        const cityFollows =
          CITY_KEYS.some((k) => restAfter.startsWith(k)) ||
          // 未知县级市/地级市（如「浙江临海市」）：省简称后跟 1-4 字 + 市
          /^[一-龥]{1,4}市/.test(restAfter) ||
          restAfter === '' ||
          restAfter.startsWith(short)
        if (!cityFollows) continue
        province = PROVINCE_SHORT[short]
      }
      provIdx = idx
      provLen = short.length
      break
    }
  }
  if (provIdx >= 0) {
    text = cutSpan(text, provIdx, provLen)
  }
  const isMunicipality = MUNICIPALITY_RE.test(province)

  // 3. 城市
  let city = ''
  if (isMunicipality) {
    // 直辖市没有下一级「市」，回填自身；清掉重复的「北京市」「市辖区」
    city = province
    // 只删除「重复的行政层级」：后接 东/西/南/北/中/大 等字时多为
    // 「北京东路」「北京大学」「上海大学」等路名校名，保留不删
    text = text
      .replace(
        /(?:北京|上海|天津|重庆)市?(?![路街巷弄号幢栋楼东西南北中大])/g,
        ' ',
      )
      .replace(/市辖区/g, ' ')
  } else {
    // 3a. 已知城市全称（杭州市）
    let cityIdx = -1
    let cityLen = 0
    let cityKey = ''
    for (const key of CITY_KEYS) {
      const full = `${key}市`
      const idx = text.indexOf(full)
      if (idx >= 0 && (cityIdx < 0 || idx < cityIdx)) {
        cityIdx = idx
        cityLen = full.length
        cityKey = key
      }
    }
    // 3b. 已知城市简称（杭州下沙…）
    if (cityIdx < 0) {
      for (const key of CITY_KEYS) {
        const idx = text.indexOf(key)
        if (idx < 0) continue
        if (cityIdx >= 0 && idx >= cityIdx) continue
        const next = text[idx + key.length] ?? ''
        if (/^[省市区路街巷弄号幢栋楼室]/.test(next)) continue
        cityIdx = idx
        cityLen = key.length
        cityKey = key
      }
    }
    if (cityIdx >= 0) {
      city = `${cityKey}市`
      if (!province) province = CITY_PROVINCE[cityKey] ?? ''
      text = cutSpan(text, cityIdx, cityLen)
    } else {
      // 3c. 未知城市全称兜底：六安市 / 阜阳市 等
      const generic = text.match(/([一-龥]{2,5}?)市/)
      if (generic && !/^(?:超市|市场|门市|上市|城市|本市)/.test(generic[0])) {
        city = generic[0]
        const idx = generic.index ?? 0
        text = cutSpan(text, idx, city.length)
      }
    }
  }

  // 4. 区 / 县 / 县级市（任意位置）
  let district = ''
  const distRe = /([一-龥]{2,8}?(?:自治县|自治旗|区|县|旗|市))/g
  for (let m = distRe.exec(text); m; m = distRe.exec(text)) {
    let cand = m[1]
    let candStart = m.index
    // 「阳光小区」「幸福社区」是小区名，不是行政区
    if (/(?:小区|社区|厂区|校区|园区|景区|库区|片区)$/.test(cand)) continue
    // 无分隔时可能把门牌/道路带进来：文三路100号西湖区 → 号西湖区
    if (/[号幢栋室层单元]/.test(cand)) {
      const lastMark = Math.max(
        ...['号', '幢', '栋', '室', '层', '单元'].map((k) =>
          cand.lastIndexOf(k)
        )
      )
      if (lastMark >= 0 && lastMark + 1 < cand.length) {
        const next = cand.slice(lastMark + 1)
        candStart += cand.length - next.length
        cand = next
      }
    } else {
      const lastMark = Math.max(
        cand.lastIndexOf('路'),
        cand.lastIndexOf('街'),
        cand.lastIndexOf('巷'),
        cand.lastIndexOf('弄')
      )
      // 保留「路南区」这类以路开头的真实区名，只裁剪夹在中间的街道名
      if (lastMark > 0 && lastMark + 1 < cand.length) {
        const next = cand.slice(lastMark + 1)
        candStart += cand.length - next.length
        cand = next
      }
    }
    if (cand.length < 2) continue
    // 姓名粘在区县前（张三西湖区）：剥掉开头姓名；姓名未识别时用剥离出的姓名补齐
    const stripped = stripNameBeforeDistrict(cand)
    if (stripped.cut) {
      if (!name) name = stripped.name
      cand = stripped.cand
    }
    district = cand
    // 整段原文（姓名 + 区县）都要从文本移除，剥出的姓名才不会漏进详细地址
    text = cutSpan(text, candStart, cand.length + stripped.cut)
    break
  }
  // 单字县（如「赵县」）：主正则要求区县名前至少 2 字，单独补一条兜底
  if (!district) {
    const m2 = text.match(/([一-龥])县/)
    if (m2) {
      district = m2[0]
      text = cutSpan(text, m2.index!, 2)
    }
  }

  // 5. 剩余部分提取姓名，其余拼回详细地址
  const rest = text.replace(/\s+/g, ' ').trim()
  if (!name) {
    const picked = pickNameFromRest(rest)
    name = picked.name
    text = picked.rest
  }
  const address = text.replace(/\s+/g, '')
  const fallbackAddress = raw
    .replace(/[，,；;、\n\r\t]/g, ' ')
    .replace(/\s+/g, '')
    .trim()
  // 已解析出省市区或手机号但没有详细地址时，地址留空而不是把整段原文塞进去
  const fallback = province || city || district || phone ? '' : fallbackAddress

  return {
    receiverName: name,
    receiverPhone: phone,
    province,
    city,
    district,
    address: address || fallback,
  }
}
