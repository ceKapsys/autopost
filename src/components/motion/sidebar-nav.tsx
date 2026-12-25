/**
 * SidebarNav, from https://motion-brew.com/components/sidebar-nav
 *
 * MIT License, Copyright (c) 2026 Md Eftakher. Free for personal and
 * commercial use: copy it, change it, ship it.
 *
 * Changed for PostPilot: rows are real links, the page groups, tags and samples are gone, the colours are ours,
 * the foot holds whatever the app puts there, and all pages fit on the phone bar without swiping.
 */

import { cn } from 'cn'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import * as React from 'react'
import { Link } from 'react-router'
import { type AnimatedIcon, PanelLeftCloseIcon, PanelLeftOpenIcon } from './icons'

export type SidebarItem = {
  to: string
  label: string
  icon: AnimatedIcon
  /** A count on the right; a dot on the icon while the rail is slim. */
  badge?: number
}

const MotionLink = motion.create(Link)
const WIDE = 248
const SLIM = 64
// Rows sit inside 12px of padding and start with a 40px icon slot.
const LABEL_W = WIDE - 24 - 40

const GLIDE = [0.22, 1, 0.36, 1] as const
const PILL = { type: 'spring', stiffness: 520, damping: 40 } as const
const TIP = { type: 'spring', stiffness: 600, damping: 42 } as const
const fold = (still: boolean) => still ? { duration: 0 } : { duration: 0.45, ease: GLIDE }

/** The pages as a bottom bar on a phone: an icon over a label, with counts on the icons. */
export function PhoneBar({ items, value }: { items: SidebarItem[]; value?: string }) {
  const id = React.useId()
  const still = !!useReducedMotion()
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t bg-card px-1.5 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-xl gap-0.5">
        {items.map(item => {
          const on = item.to === value
          return (
            <MotionLink key={item.to} to={item.to} aria-current={on ? 'page' : undefined} whileTap={still ? undefined : { scale: 0.94 }}
              className={cn('relative flex min-h-13 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] leading-none font-medium',
                on ? 'text-ink' : 'text-muted-foreground')}>
              {on && <motion.span layoutId={`${id}-bar`} className="absolute inset-0 rounded-2xl bg-ink/[0.07]" transition={still ? { duration: 0 } : PILL} />}
              <span className="relative grid size-6 place-items-center">
                <item.icon className="size-[22px]" />
                {!!item.badge && (
                  <span className="absolute -top-1.5 -right-2.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[11px] text-primary-foreground tabular-nums ring-2 ring-card">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
              <span className="relative max-w-full truncate">{item.label}</span>
            </MotionLink>
          )
        })}
      </div>
    </nav>
  )
}

/**
 * An app sidebar that folds between a full rail of icons and labels and a slim rail of icons only. The card glides to
 * its new width while the icons hold still, labels blur out and come back one after another, count badges become dots,
 * and one dark tooltip slides from row to row. A soft pill glides to the chosen page and a lighter one follows the
 * pointer. The arrow keys move through the rows. Reduced motion keeps every state without movement.
 */
export function SidebarNav({ brand, logo, items, value, collapsed, onCollapsedChange, foot, footTip, className }: {
  brand: string
  /** The logo mark, about 28px. It stays on the slim rail. */
  logo: React.ReactNode
  items: SidebarItem[]
  value?: string
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  foot?: React.ReactNode
  footTip?: string
  className?: string
}) {
  const still = !!useReducedMotion()
  const id = React.useId()
  const root = React.useRef<HTMLElement>(null)
  const [hover, setHover] = React.useState<string | null>(null)

  // One tooltip for the slim rail, sliding to the row under the pointer.
  const [tip, setTip] = React.useState<{ label: string; note?: string; y: number } | null>(null)
  const showTip = (el: HTMLElement, label: string, note?: string) => {
    if (!collapsed || !root.current) return
    const a = el.getBoundingClientRect()
    setTip({ label, note, y: a.top - root.current.getBoundingClientRect().top + a.height / 2 })
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const rows = [...root.current?.querySelectorAll<HTMLElement>('[data-nav-row]') ?? []]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    e.preventDefault()
    rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length].focus()
  }

  const fade = (order: number) => ({
    initial: false as const,
    animate: collapsed ? { opacity: 0, x: -6, filter: 'blur(4px)' } : { opacity: 1, x: 0, filter: 'blur(0px)' },
    transition: still ? { duration: 0 }
      : collapsed ? { duration: 0.16, ease: 'easeOut' as const } : { duration: 0.32, ease: GLIDE, delay: 0.1 + order * 0.02 },
  })
  const pill = (layout: string, tone: string) => (
    <motion.span layoutId={`${id}-${layout}`} className={cn('absolute inset-0 rounded-xl', tone)} transition={still ? { duration: 0 } : PILL} />
  )
  const both = (on: boolean) => ({ initial: false as const, animate: { opacity: on ? 1 : 0, scale: on ? 1 : 0.7 }, transition: { duration: still ? 0 : 0.2 } })

  return (
    <aside ref={root} aria-label="Sidebar" onKeyDown={onKey} className={cn('relative isolate flex h-full flex-col py-3 text-ink', className)}>
      <motion.div className="flex min-h-0 flex-1 flex-col" initial={false} animate={{ width: collapsed ? SLIM : WIDE }} transition={fold(still)}>
        <div className="relative px-3">
          <div className="flex h-10 items-center">
            <span className="grid size-10 shrink-0 place-items-center">{logo}</span>
            <div className="min-w-0 flex-1 overflow-hidden">
              <motion.span className="block pl-1 text-xl font-semibold tracking-[-0.02em] whitespace-nowrap" {...fade(0)}>{brand}</motion.span>
            </div>
          </div>
          {/* Room under the logo for the fold button while the rail is slim. */}
          <motion.div aria-hidden initial={false} animate={{ height: collapsed ? 48 : 0 }} transition={fold(still)} />
          <motion.button type="button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
            onClick={() => { onCollapsedChange(!collapsed); setTip(null) }}
            onPointerEnter={e => showTip(e.currentTarget, 'Expand sidebar')} onPointerLeave={() => setTip(null)}
            onFocus={e => showTip(e.currentTarget, 'Expand sidebar')} onBlur={() => setTip(null)}
            initial={false} animate={{ x: collapsed ? 0 : WIDE - 24 - 40, y: collapsed ? 48 : 0 }}
            whileTap={still ? undefined : { scale: 0.92 }} transition={fold(still)}
            className="absolute top-0 left-3 grid size-10 cursor-pointer place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-ink/[0.05] hover:text-ink">
            <motion.span className="absolute inset-0 grid place-items-center" {...both(!collapsed)}><PanelLeftCloseIcon className="size-[18px]" /></motion.span>
            <motion.span className="absolute inset-0 grid place-items-center" {...both(collapsed)}><PanelLeftOpenIcon className="size-[18px]" /></motion.span>
          </motion.button>
        </div>

        <nav aria-label="Main" onPointerLeave={() => { setHover(null); setTip(null) }}
          className="mt-4 min-h-0 flex-1 space-y-0.5 overflow-x-hidden overflow-y-auto px-3 pb-2 [scrollbar-width:none]">
          {items.map((item, order) => {
            const active = item.to === value
            const lit = active || hover === item.to
            const enter = (e: { currentTarget: HTMLElement }) => {
              setHover(item.to)
              showTip(e.currentTarget, item.label, item.badge ? `${item.badge} waiting` : undefined)
            }
            return (
              <MotionLink key={item.to} to={item.to} data-nav-row aria-label={collapsed ? item.label : undefined} aria-current={active ? 'page' : undefined}
                onPointerEnter={enter} onFocus={enter} onBlur={() => { setHover(null); setTip(null) }}
                whileTap={still ? undefined : { scale: 0.97 }}
                className="relative flex h-10 w-full items-center rounded-xl text-[15px] font-medium focus-visible:-outline-offset-2">
                {active && pill('active', 'bg-ink/[0.07]')}
                {hover === item.to && !active && pill('hover', 'bg-ink/[0.035]')}
                <span className={cn('relative grid size-10 shrink-0 place-items-center transition-colors duration-200', active ? 'text-primary' : lit ? 'text-ink' : 'text-muted-foreground')}>
                  <item.icon className="size-[18px]" active={hover === item.to} />
                  {!!item.badge && (
                    <motion.span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-background" initial={false}
                      animate={{ scale: collapsed ? 1 : 0, opacity: collapsed ? 1 : 0 }}
                      transition={still ? { duration: 0 } : collapsed ? { type: 'spring', stiffness: 500, damping: 22, delay: 0.25 } : { duration: 0.12 }} />
                  )}
                </span>
                <span className="relative min-w-0 flex-1 self-stretch overflow-hidden">
                  <motion.span className="flex h-full items-center gap-2 pr-2" style={{ width: LABEL_W }} {...fade(order + 1)}>
                    <span className={cn('min-w-0 flex-1 truncate transition-colors duration-200', lit ? 'text-ink' : 'text-muted-foreground')}>{item.label}</span>
                    {!!item.badge && (
                      <motion.span animate={{ scale: hover === item.to && !still ? [1, 1.18, 1] : 1 }} transition={{ duration: 0.35 }}
                        className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums">
                        {item.badge > 99 ? '99+' : item.badge}
                      </motion.span>
                    )}
                  </motion.span>
                </span>
              </MotionLink>
            )
          })}
        </nav>

        {foot && (
          <div className="border-t px-3 pt-3" onPointerEnter={e => footTip && showTip(e.currentTarget, footTip)} onPointerLeave={() => setTip(null)}>
            <div className="overflow-hidden">{foot}</div>
          </div>
        )}
      </motion.div>

      {/* The slim rail's tooltip, one for every row, sliding between them. */}
      <AnimatePresence>
        {collapsed && tip && (
          <motion.div className="pointer-events-none absolute top-0 z-20" style={{ left: SLIM + 8 }}
            initial={{ opacity: 0, x: -6, y: tip.y, scale: 0.96 }} animate={{ opacity: 1, x: 0, y: tip.y, scale: 1 }}
            exit={{ opacity: 0, x: -4, scale: 0.97, transition: { duration: 0.12 } }} transition={still ? { duration: 0 } : TIP}>
            <div className="flex -translate-y-1/2 items-center gap-2 rounded-lg bg-ink px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-card">
              {tip.label}
              {tip.note && <span className="text-card/70">{tip.note}</span>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </aside>
  )
}
