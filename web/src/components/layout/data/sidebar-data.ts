import {
  LayoutDashboard,
  Monitor,
  Bell,
  Palette,
  Settings,
  Wrench,
  UserCog,
  ClipboardList,
  Wallet,
  Send,
  LifeBuoy,
  Command,
  Shirt,
  Users,
  Store,
  BarChart3,
  TrendingUp,
  Database,
  SlidersHorizontal,
  KeyRound,
  PackageCheck,
} from 'lucide-react'
import { type SidebarData } from '../types'

export const sidebarData: SidebarData = {
  user: {
    name: '管理员',
    email: 'admin',
    avatar: '/avatars/shadcn.jpg',
  },
  teams: [
    {
      name: 'Ale Studio',
      logo: Command,
      plan: 'Ale Studio',
    },
  ],
  navGroups: [
    {
      title: '总览',
      items: [
        {
          title: '仪表盘',
          url: '/',
          icon: LayoutDashboard,
        },
      ],
    },
    {
      title: '经营',
      items: [
        {
          title: '销售订单',
          url: '/orders',
          icon: ClipboardList,
        },
        {
          title: '新建订单',
          url: '/orders/new',
          icon: Wallet,
        },
        {
          title: '订单统计',
          url: '/order-stats',
          icon: TrendingUp,
        },
        {
          title: '发货管理',
          url: '/shipments',
          icon: Send,
        },
        {
          title: '售后管理',
          url: '/aftersales',
          icon: LifeBuoy,
        },
      ],
    },
    {
      title: '货品与往来',
      items: [
        {
          title: '商品款式',
          url: '/products',
          icon: Shirt,
        },
        {
          title: '客户管理',
          url: '/customers',
          icon: Users,
        },
        {
          title: '档口管理',
          url: '/stalls',
          icon: Store,
        },
        {
          title: '档口自提',
          url: '/pickup',
          icon: PackageCheck,
        },
      ],
    },
    {
      title: '分析',
      items: [
        {
          title: '统计分析',
          url: '/reports',
          icon: BarChart3,
        },
        {
          title: '基础数据',
          url: '/base',
          icon: Database,
        },
      ],
    },
    {
      title: '其他',
      items: [
        {
          title: '设置',
          icon: Settings,
          items: [
            {
              title: '个人资料',
              url: '/settings',
              icon: UserCog,
            },
            {
              title: '账号',
              url: '/settings/account',
              icon: Wrench,
            },
            {
              title: '安全',
              url: '/settings/security',
              icon: KeyRound,
            },
            {
              title: '外观',
              url: '/settings/appearance',
              icon: Palette,
            },
            {
              title: '通知',
              url: '/settings/notifications',
              icon: Bell,
            },
            {
              title: '显示',
              url: '/settings/display',
              icon: Monitor,
            },
            {
              title: '系统参数',
              url: '/settings/system',
              icon: SlidersHorizontal,
            },
          ],
        },
      ],
    },
  ],
}
