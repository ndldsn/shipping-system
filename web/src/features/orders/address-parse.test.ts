import { describe, expect, it } from 'vitest'
import { isLikelyName, parseAddress } from './address-parse'

describe('parseAddress', () => {
  it('普通省份的省/市/区/详细地址识别保持不变', () => {
    expect(
      parseAddress('张三 13800138000 浙江省杭州市西湖区文三路100号')
    ).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it('自治区与手机号带空格的格式正常识别', () => {
    expect(
      parseAddress('王五 158 6165 2126 广西壮族自治区南宁市青秀区民族大道1号')
    ).toEqual({
      receiverName: '王五',
      receiverPhone: '15861652126',
      province: '广西壮族自治区',
      city: '南宁市',
      district: '青秀区',
      address: '民族大道1号',
    })
  })

  it.each([
    ['北京市', '朝阳区', '建国路100号'],
    ['上海市', '浦东新区', '张江路1号'],
    ['天津市', '和平区', '南京路88号'],
    ['重庆市', '渝中区', '解放碑1号'],
  ])(
    '直辖市 %s：市字段回填为自身，区县与详细地址正确拆分',
    (province, district, address) => {
      expect(
        parseAddress(`张三 13800138000 ${province}${district}${address}`)
      ).toEqual({
        receiverName: '张三',
        receiverPhone: '13800138000',
        province,
        city: province,
        district,
        address,
      })
    }
  )

  it('直辖市写简称时自动补全为「…市」', () => {
    expect(parseAddress('张三 13800138000 北京朝阳区建国路100号')).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '北京市',
      city: '北京市',
      district: '朝阳区',
      address: '建国路100号',
    })
    expect(parseAddress('重庆渝中区解放碑1号').province).toBe('重庆市')
  })

  it('兼容直辖市地址里重复的市级或「市辖区」冗余层级', () => {
    expect(parseAddress('上海市 上海市 浦东新区 张江路1号')).toEqual({
      receiverName: '',
      receiverPhone: '',
      province: '上海市',
      city: '上海市',
      district: '浦东新区',
      address: '张江路1号',
    })
    expect(parseAddress('北京市 市辖区 朝阳区 建国路100号').district).toBe(
      '朝阳区'
    )
  })

  it('无手机号时不会把直辖市名误识别为收件人', () => {
    expect(parseAddress('北京市 朝阳区 建国路100号')).toEqual({
      receiverName: '',
      receiverPhone: '',
      province: '北京市',
      city: '北京市',
      district: '朝阳区',
      address: '建国路100号',
    })
  })

  it('手机号后跟姓名、省略省市后缀且地址含学校名时正确识别', () => {
    expect(
      parseAddress('杭州下沙经济开发区学正街809号文海中学，15257162753钱斌丽')
    ).toEqual({
      receiverName: '钱斌丽',
      receiverPhone: '15257162753',
      province: '浙江省',
      city: '杭州市',
      district: '下沙经济开发区',
      address: '学正街809号文海中学',
    })
  })

  it.each([
    '13800138000 浙江省杭州市西湖区文三路100号 张三',
    '文三路100号 西湖区 杭州市 浙江省 张三 13800138000',
    '地址：浙江省杭州市西湖区文三路100号 收件人：张三 手机：13800138000',
  ])('顺序打乱仍能正确识别：%s', (raw) => {
    expect(parseAddress(raw)).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it.each([
    '13800138000张三浙江省杭州市西湖区文三路100号',
    '文三路100号西湖区杭州市浙江省张三13800138000',
    '张三13800138000浙江省杭州市西湖区文三路100号',
    '浙江省杭州市西湖区文三路100号张三13800138000',
  ])('无标点无空格仍能正确识别：%s', (raw) => {
    expect(parseAddress(raw)).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it.each([
    '15257162753钱斌丽杭州下沙经济开发区学正街809号文海中学',
    '杭州下沙经济开发区学正街809号文海中学钱斌丽15257162753',
    '杭州下沙经济开发区学正街809号文海中学15257162753钱斌丽',
  ])('无标点且含省略省市/学校名仍能正确识别：%s', (raw) => {
    expect(parseAddress(raw)).toEqual({
      receiverName: '钱斌丽',
      receiverPhone: '15257162753',
      province: '浙江省',
      city: '杭州市',
      district: '下沙经济开发区',
      address: '学正街809号文海中学',
    })
  })

  it.each([
    [
      '15257162753钱斌丽学正街809号文海中学',
      '钱斌丽',
      '15257162753',
      '学正街809号文海中学',
    ],
    [
      '13800138000欧阳娜娜文三路100号',
      '欧阳娜娜',
      '13800138000',
      '文三路100号',
    ],
    ['13800138000王小明学正街809号', '王小明', '13800138000', '学正街809号'],
  ])(
    '手机号在前且姓名紧邻地址时保留完整姓名：%s',
    (raw, receiverName, receiverPhone, address) => {
      expect(parseAddress(raw)).toEqual({
        receiverName,
        receiverPhone,
        province: '',
        city: '',
        district: '',
        address,
      })
    }
  )

  it('手机号后紧跟省市简称时不会把省名当姓名，仍提取末尾真实姓名', () => {
    expect(parseAddress('13800138000浙江杭州文三路100号 张三')).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '',
      address: '文三路100号',
    })
  })

  it('地址与姓名之间的独立楼盘词不会被当姓名或拼入详址', () => {
    expect(parseAddress('浙江省杭州市西湖区文三路100号 万科 张三')).toEqual({
      receiverName: '张三',
      receiverPhone: '',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it.each([
    [
      '13800138000浙江省杭州市西湖区海创园文三路100号 张三',
      '浙江省',
      '杭州市',
      '西湖区',
      '海创园文三路100号',
    ],
    [
      '13800138000广东省深圳市南山区科技园1号 张三',
      '广东省',
      '深圳市',
      '南山区',
      '科技园1号',
    ],
    [
      '吉林省吉林市船营区解放中路1号 张三',
      '吉林省',
      '吉林市',
      '船营区',
      '解放中路1号',
    ],
  ])(
    '园区词、路名首字与地址词不被当成姓名：%s',
    (raw, province, city, district, address) => {
      expect(parseAddress(raw)).toEqual({
        receiverName: '张三',
        receiverPhone: raw.startsWith('13800138000') ? '13800138000' : '',
        province,
        city,
        district,
        address,
      })
    }
  )

  it('三字姓名紧贴区县时可完整剥离为姓名', () => {
    expect(parseAddress('钱斌丽西湖区文三路100号')).toEqual({
      receiverName: '钱斌丽',
      receiverPhone: '',
      province: '',
      city: '',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it.each([
    [
      '张三13800138000浙江省杭州市经济开发区文一西路100号',
      '13800138000',
      '经济开发区',
    ],
    [
      '浙江省杭州市高新技术开发区文一西路100号 张三',
      '',
      '高新技术开发区',
    ],
  ])(
    '开发区完整保留为区县且不误作姓名：%s',
    (raw, receiverPhone, district) => {
      expect(parseAddress(raw)).toEqual({
        receiverName: '张三',
        receiverPhone,
        province: '浙江省',
        city: '杭州市',
        district,
        address: '文一西路100号',
      })
    }
  )

  it.each([
    [
      '张三13800138000北京市朝阳区北京东路1号',
      '北京市',
      '朝阳区',
      '北京东路1号',
    ],
    [
      '张三13800138000北京市海淀区北京大学1号',
      '北京市',
      '海淀区',
      '北京大学1号',
    ],
    [
      '张三13800138000上海市浦东新区上海大学1号',
      '上海市',
      '浦东新区',
      '上海大学1号',
    ],
  ])(
    '直辖市只清理重复行政层级，不误删路名校名：%s',
    (raw, province, district, address) => {
      expect(parseAddress(raw)).toEqual({
        receiverName: '张三',
        receiverPhone: '13800138000',
        province,
        city: province,
        district,
        address,
      })
    }
  )

  it('单字县可作为区县识别', () => {
    expect(parseAddress('河北省石家庄市赵县柏林大街1号 张三')).toEqual({
      receiverName: '张三',
      receiverPhone: '',
      province: '河北省',
      city: '石家庄市',
      district: '赵县',
      address: '柏林大街1号',
    })
  })

  it('仅有地级市全称时也能反推省份并正确识别区县', () => {
    expect(parseAddress('张三13800138000吉林市船营区解放中路1号')).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '吉林省',
      city: '吉林市',
      district: '船营区',
      address: '解放中路1号',
    })
  })

  it('省简称后的未知县级市不会被拼进省份或城市名', () => {
    expect(parseAddress('张三13800138000浙江临海市古城街道1号')).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '临海市',
      district: '',
      address: '古城街道1号',
    })
  })
})

describe('isLikelyName', () => {
  it('行政区划名不算人名，普通姓名算人名', () => {
    expect(isLikelyName('北京市')).toBe(false)
    expect(isLikelyName('朝阳区')).toBe(false)
    expect(isLikelyName('浙江省')).toBe(false)
    expect(isLikelyName('张三')).toBe(true)
    expect(isLikelyName('吴')).toBe(true)
    expect(isLikelyName('建发广场')).toBe(false)
    expect(isLikelyName('文海中学')).toBe(false)
    expect(isLikelyName('钱斌丽')).toBe(true)
  })
})
