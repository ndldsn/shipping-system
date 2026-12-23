import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowRight,
  ChevronRight,
  Laptop,
  Moon,
  Package,
  Receipt,
  Shirt,
  Store,
  Sun,
  Truck,
  User,
} from 'lucide-react'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { globalSearch } from '@/lib/api'
import { sidebarData } from './layout/data/sidebar-data'
import { ScrollArea } from './ui/scroll-area'

export function CommandMenu() {
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { open, setOpen } = useSearch()
  const [query, setQuery] = React.useState('')
  const [debounced, setDebounced] = React.useState('')

  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250)
    return () => clearTimeout(t)
  }, [query])

  const { data } = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: () => globalSearch(debounced),
    enabled: open && debounced.length >= 1,
  })

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setQuery('')
      setDebounced('')
      setOpen(false)
      command()
    },
    [setOpen]
  )

  const hasResult =
    !!data &&
    (data.orders.length > 0 ||
      data.tracks.length > 0 ||
      data.products.length > 0 ||
      data.customers.length > 0 ||
      data.stalls.length > 0)

  const navMatches = sidebarData.navGroups.flatMap((group) =>
    group.items.flatMap((navItem) => {
      const items = navItem.url
        ? [{ title: navItem.title, url: navItem.url, parent: group.title }]
        : (navItem.items ?? []).map((sub) => ({
            title: `${navItem.title} / ${sub.title}`,
            url: sub.url!,
            parent: group.title,
          }))
      return items.filter(
        (it) => !debounced || it.title.toLowerCase().includes(debounced.toLowerCase())
      )
    })
  )

  return (
    <CommandDialog
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setDebounced('')
        }
      }}
      shouldFilter={false}
      title='全局搜索'
      description='搜订单 / 运单 / 商品 / 客户 / 档口 / 菜单'
    >
      <CommandInput
        placeholder='搜订单号 / 运单号 / 款名 / 微信名 / 客户 / 档口…'
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <ScrollArea type='hover' className='h-72 pe-1'>
          {!debounced && (
            <>
              {sidebarData.navGroups.map((group) => (
                <CommandGroup key={group.title} heading={group.title}>
                  {group.items.map((navItem, i) => {
                    if (navItem.url)
                      return (
                        <CommandItem
                          key={`${navItem.url}-${i}`}
                          value={navItem.title}
                          onSelect={() => runCommand(() => navigate({ to: navItem.url }))}
                        >
                          <div className='flex size-4 items-center justify-center'>
                            <ArrowRight className='size-2 text-muted-foreground/80' />
                          </div>
                          {navItem.title}
                        </CommandItem>
                      )
                    return navItem.items?.map((subItem, j) => (
                      <CommandItem
                        key={`${navItem.title}-${subItem.url}-${j}`}
                        value={`${navItem.title}-${subItem.url}`}
                        onSelect={() => runCommand(() => navigate({ to: subItem.url }))}
                      >
                        <div className='flex size-4 items-center justify-center'>
                          <ArrowRight className='size-2 text-muted-foreground/80' />
                        </div>
                        {navItem.title} <ChevronRight /> {subItem.title}
                      </CommandItem>
                    ))
                  })}
                </CommandGroup>
              ))}
              <CommandSeparator />
            </>
          )}

          {debounced && !hasResult && navMatches.length === 0 && (
            <CommandEmpty>没有找到「{debounced}」相关结果</CommandEmpty>
          )}

          {debounced && !!data?.orders.length && (
            <CommandGroup heading='订单'>
              {data.orders.map((o) => (
                <CommandItem
                  key={`o-${o.id}`}
                  value={`order-${o.id}`}
                  onSelect={() =>
                    runCommand(() => navigate({ to: '/orders/$orderId', params: { orderId: String(o.id) } }))
                  }
                >
                  <Receipt className='size-4 text-muted-foreground/80' />
                  {o.orderNo}｜{o.productName} {o.color}/{o.size}｜{o.receiverName}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced && !!data?.tracks.length && (
            <CommandGroup heading='运单'>
              {data.tracks.map((t) => (
                <CommandItem
                  key={`t-${t.id}`}
                  value={`track-${t.id}`}
                  onSelect={() =>
                    runCommand(() => navigate({ to: '/orders/$orderId', params: { orderId: String(t.orderId) } }))
                  }
                >
                  <Truck className='size-4 text-muted-foreground/80' />
                  {t.trackingNo}｜{t.expressCompany ?? '快递'}｜{t.legType === 'inbound' ? '档口→我' : '我→客户'}｜{t.order.orderNo}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced && !!data?.products.length && (
            <CommandGroup heading='商品'>
              {data.products.map((p) => (
                <CommandItem
                  key={`p-${p.id}`}
                  value={`product-${p.id}`}
                  onSelect={() => runCommand(() => navigate({ to: '/products' }))}
                >
                  <Shirt className='size-4 text-muted-foreground/80' />
                  {p.name}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced && !!data?.customers.length && (
            <CommandGroup heading='客户'>
              {data.customers.map((c) => (
                <CommandItem
                  key={`c-${c.id}`}
                  value={`customer-${c.id}`}
                  onSelect={() => runCommand(() => navigate({ to: '/customers' }))}
                >
                  <User className='size-4 text-muted-foreground/80' />
                  {c.name}｜{c.wechat ?? c.phone ?? '—'}｜{c.city ?? ''}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced && !!data?.stalls.length && (
            <CommandGroup heading='档口'>
              {data.stalls.map((s) => (
                <CommandItem
                  key={`s-${s.id}`}
                  value={`stall-${s.id}`}
                  onSelect={() => runCommand(() => navigate({ to: '/stalls' }))}
                >
                  <Store className='size-4 text-muted-foreground/80' />
                  {s.name}｜{s.contact ?? s.wechat ?? '—'}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced && navMatches.length > 0 && (
            <CommandGroup heading='菜单'>
              {navMatches.map((it, i) => (
                <CommandItem
                  key={`nav-${i}`}
                  value={`nav-${it.url}`}
                  onSelect={() => runCommand(() => navigate({ to: it.url }))}
                >
                  <Package className='size-4 text-muted-foreground/80' />
                  {it.title}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {!debounced && (
            <>
              <CommandSeparator />
              <CommandGroup heading='主题'>
                <CommandItem onSelect={() => runCommand(() => setTheme('light'))}>
                  <Sun /> <span>浅色</span>
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => setTheme('dark'))}>
                  <Moon className='scale-90' />
                  <span>深色</span>
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => setTheme('system'))}>
                  <Laptop />
                  <span>跟随系统</span>
                </CommandItem>
              </CommandGroup>
            </>
          )}
        </ScrollArea>
      </CommandList>
    </CommandDialog>
  )
}
