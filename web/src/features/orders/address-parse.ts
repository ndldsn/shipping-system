/** 直辖市：省级与市级为同一级，解析时「市」字段回填为直辖市自身 */
const MUNICIPALITY_RE = /^(?:北京|上海|天津|重庆)市?$/

/** 是否像人名：1-4 字中文/字母，且不像地址楼盘词或行政区划名 */
export function isLikelyName(s: string): boolean {
  if (!s || s.length < 1 || s.length > 4) return false
  if (!/^[一-龥A-Za-z]+$/.test(s)) return false
  // 「北京市 朝阳区 …」这类无手机号的地址，开头的行政区划名不能被当成收件人
  if (
    MUNICIPALITY_RE.test(s) ||
    /(?:省|市|区|县|旗|盟|州|自治区|自治州|地区)$/.test(s)
  ) {
    return false
  }
  if (
    /幢|号|室|单元|楼层|栋|路|街|巷|小区|大厦|广场|花园|公寓|别墅|大楼|大院|新村|名邸|公馆|大道|大街|华都|华城|华府|华庭|豪园|雅苑|佳苑|名苑|花苑|花城|水岸|半岛|港湾|中心|国际/.test(
      s,
    )
  ) {
    return false
  }
  // 4 字且以楼盘常见字结尾 → 多半是楼盘名
  if (s.length === 4 && /[都城府湾园庄邸阁轩苑居寓村坊台堡堂庐舍]$/.test(s)) return false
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

/** 粘贴整段地址自动识别：姓名 / 手机号 / 省市区 / 详细地址 */
export function parseAddress(raw: string): ParsedAddress {
  // 归一化：分隔符→空格，压缩空白（含换行）
  const text = raw
    .replace(/[，,；;、\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 1. 手机号（允许内部空格/横线，如 158 6165 2126）
  const phoneM = text.match(/1[3-9](?:[\s-]?\d){9}/)
  let phone = ''
  let before = text
  let after = ''
  if (phoneM) {
    phone = phoneM[0].replace(/[\s-]/g, '')
    before = text.slice(0, phoneM.index).replace(/[\s-]+$/, '')
    after = text.slice(phoneM.index! + phoneM[0].length).replace(/^[\s-]+/, '')
  }

  // 2. 姓名：优先紧挨手机号（前/后），其次整段开头
  let name = ''
  // 2a. 手机号前的 1-4 字（如「…天朝华都21幢504 吴158…」取「吴」）
  const nb = before.match(/([一-龥A-Za-z]{1,4})$/)
  if (nb && isLikelyName(nb[1])) {
    name = nb[1]
    before = before.slice(0, before.length - name.length).replace(/[\s-]+$/, '')
  }
  // 2b. 手机号后的 1-4 字
  if (!name && after) {
    const na = after.match(/^([一-龥A-Za-z]{1,4})/)
    if (na && isLikelyName(na[1])) {
      name = na[1]
      after = after.slice(name.length).replace(/^[\s-]+/, '')
    }
  }
  // 2c. 整段开头（如「张三 江苏省…」），仅取 2-3 字常见姓名长度
  if (!name) {
    const ns = before.match(/^([一-龥A-Za-z]{2,3})\s+/)
    if (ns && isLikelyName(ns[1])) {
      name = ns[1]
      before = before.slice(name.length).trim()
    }
  }

  // 3. 省 / 市 / 区县 + 详细地址
  let rest = `${before} ${after}`.replace(/\s+/g, ' ').trim()

  const provinceMatch = rest.match(/^((?:北京|上海|天津|重庆)市?|.*?省|.*?自治区)/)
  const matchedProvince = provinceMatch?.[1] ?? ''
  const isMunicipality = MUNICIPALITY_RE.test(matchedProvince)
  // 直辖市简称（如「北京朝阳区…」）统一补「市」，与表单习惯一致
  const province = isMunicipality
    ? matchedProvince.replace(/^(北京|上海|天津|重庆)$/, '$1市')
    : matchedProvince
  if (provinceMatch) rest = rest.slice(provinceMatch[0].length).trim()

  let city: string
  if (isMunicipality) {
    // 直辖市下面没有下一级「市」，回填为自身，避免「市」必填校验失败
    city = province
    // 兼容「北京 北京市 朝阳区…」与「北京市 市辖区 朝阳区…」两种冗余写法
    rest = rest.replace(/^(?:北京|上海|天津|重庆)市?\s*/, '')
    rest = rest.replace(/^市辖区\s*/, '')
  } else {
    const cityMatch = rest.match(/^(.*?市|.*?自治州|.*?地区)/)
    city = cityMatch?.[1] ?? ''
    if (cityMatch) rest = rest.slice(cityMatch[0].length).trim()
  }

  const districtMatch = rest.match(/^(.*?区|.*?县|.*?市|.*?旗)/)
  const district = districtMatch?.[1] ?? ''
  if (districtMatch) rest = rest.slice(districtMatch[0].length).trim()

  return {
    receiverName: name,
    receiverPhone: phone,
    province,
    city,
    district,
    address: rest || text,
  }
}
