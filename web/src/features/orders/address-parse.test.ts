import { describe, expect, it } from 'vitest'
import { isLikelyName, parseAddress } from './address-parse'

describe('parseAddress', () => {
  it('普通省份的省/市/区/详细地址识别保持不变', () => {
    expect(parseAddress('张三 13800138000 浙江省杭州市西湖区文三路100号')).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    })
  })

  it('自治区与手机号带空格的格式正常识别', () => {
    expect(parseAddress('王五 158 6165 2126 广西壮族自治区南宁市青秀区民族大道1号')).toEqual({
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
  ])('直辖市 %s：市字段回填为自身，区县与详细地址正确拆分', (province, district, address) => {
    expect(parseAddress(`张三 13800138000 ${province}${district}${address}`)).toEqual({
      receiverName: '张三',
      receiverPhone: '13800138000',
      province,
      city: province,
      district,
      address,
    })
  })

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
    expect(parseAddress('北京市 市辖区 朝阳区 建国路100号').district).toBe('朝阳区')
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
})

describe('isLikelyName', () => {
  it('行政区划名不算人名，普通姓名算人名', () => {
    expect(isLikelyName('北京市')).toBe(false)
    expect(isLikelyName('朝阳区')).toBe(false)
    expect(isLikelyName('浙江省')).toBe(false)
    expect(isLikelyName('张三')).toBe(true)
    expect(isLikelyName('吴')).toBe(true)
    expect(isLikelyName('建发广场')).toBe(false)
  })
})
