/**
 * The animated icons used by the Motion Brew components in this folder (https://motion-brew.com).
 *
 * MIT License, Copyright (c) 2026 Md Eftakher.
 * Adapted from lucide-animated (https://lucide-animated.com), MIT License, Copyright (c) 2024-2026 pqoqubbw.
 * Icon shapes from Lucide (https://lucide.dev), ISC License. Permission is hereby granted, free of charge, to any
 * person obtaining a copy of this software, to deal in it without restriction, provided the above copyright notice
 * and this permission notice are included in all copies or substantial portions.
 *
 * Changed for PostPilot: the code that every icon repeated is written once, and only the icons in use are kept.
 */

import { cn } from 'cn'
import { type LegacyAnimationControls, motion, useAnimation, useReducedMotion, type Variants } from 'motion/react'
import { type ComponentType, type ReactNode, useEffect, useRef } from 'react'

export type IconProps = { className?: string; active?: boolean; strokeWidth?: number }
export type AnimatedIcon = ComponentType<IconProps>

/** Plays while `active`, or while the button or link around it is hovered. Reduced motion keeps it still. */
const icon = (draw: (controls: LegacyAnimationControls) => ReactNode, whole?: Variants): AnimatedIcon =>
  function Icon({ className, active, strokeWidth = 2 }) {
    const controls = useAnimation()
    const wrap = useRef<HTMLSpanElement>(null)
    const still = useReducedMotion()
    useEffect(() => {
      if (still) return
      const play = () => void controls.start('animate')
      const rest = () => void controls.start('normal')
      if (active !== undefined) return void (active ? play : rest)()
      const host = wrap.current?.closest<HTMLElement>('button, a, label')
      host?.addEventListener('pointerenter', play)
      host?.addEventListener('pointerleave', rest)
      return () => {
        host?.removeEventListener('pointerenter', play)
        host?.removeEventListener('pointerleave', rest)
      }
    }, [active, controls, still])
    return (
      <span ref={wrap} aria-hidden="true"
        className={cn('inline-grid size-6 shrink-0 place-items-center align-middle [&>svg]:size-full', className)}>
        <motion.svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
          strokeLinecap="round" strokeLinejoin="round" style={{ overflow: 'visible' }}
          animate={whole ? controls : undefined} variants={whole}>
          {draw(controls)}
        </motion.svg>
      </span>
    )
  }

export const HomeIcon = icon(c => (
  <>
    <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <motion.path animate={c} d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" transition={{ duration: 0.6, opacity: { duration: 0.2 } }}
      variants={{ normal: { pathLength: 1, opacity: 1 }, animate: { opacity: [0, 1], pathLength: [0, 1] } }} />
  </>
))

const DOTS: Variants = {
  normal: { opacity: 1, transition: { duration: 0.2 } },
  animate: (i: number) => ({ opacity: [1, 0.3, 1], transition: { delay: i * 0.1, duration: 0.4, times: [0, 0.5, 1] } }),
}
export const CalendarDaysIcon = icon(c => (
  <>
    <path d="M8 2v4M16 2v4M3 10h18" />
    <rect height="18" rx="2" width="18" x="3" y="4" />
    {[8, 12, 16, 8, 12, 16].map((cx, i) => (
      <motion.circle key={i} animate={c} custom={i} cx={cx} cy={i < 3 ? 14 : 18} r="1" fill="currentColor" stroke="none" initial="normal" variants={DOTS} />
    ))}
  </>
))

export const SquarePenIcon = icon(c => (
  <>
    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <motion.path animate={c}
      d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"
      variants={{ normal: { rotate: 0, x: 0, y: 0 }, animate: { rotate: [-0.5, 0.5, -0.5], x: [0, -1, 1.5, 0], y: [0, 1.5, -1, 0] } }} />
  </>
))

const TICK: Variants = {
  normal: { opacity: 1, pathLength: 1, scale: 1, transition: { duration: 0.3, opacity: { duration: 0.1 } } },
  animate: (i: number) => ({
    opacity: [0, 1], pathLength: [0, 1], scale: [0.5, 1],
    transition: { duration: 0.4, opacity: { duration: 0.1 }, delay: 0.1 * i },
  }),
}
export const CheckCheckIcon = icon(c => (
  <>
    <motion.path animate={c} custom={0} d="M2 12 7 17L18 6" initial="normal" variants={TICK} />
    <motion.path animate={c} custom={1} d="M13 16L14.5 17.5L22 10" initial="normal" variants={TICK} />
  </>
))

export const MessageCircleIcon = icon(() => <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />, {
  normal: { scale: 1, rotate: 0 },
  animate: {
    scale: 1.05, rotate: [0, -7, 7, 0],
    transition: { rotate: { duration: 0.5, ease: 'easeInOut' }, scale: { type: 'spring', stiffness: 400, damping: 10 } },
  },
})

export const SettingsIcon = icon(() => (
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>
), {
  normal: { rotate: 0, transition: { type: 'spring', stiffness: 50, damping: 10 } },
  animate: { rotate: 180, transition: { type: 'spring', stiffness: 50, damping: 10 } },
})

const panel = (d: string, x: number) => icon(c => (
  <>
    <rect height="18" rx="2" width="18" x="3" y="3" />
    <path d="M9 3v18" />
    <motion.path animate={c} d={d} transition={{ times: [0, 0.4, 1], duration: 0.5 }} variants={{ normal: { x: 0 }, animate: { x: [0, x, 0] } }} />
  </>
))
export const PanelLeftCloseIcon = panel('m16 15-3-3 3-3', -1.5)
export const PanelLeftOpenIcon = panel('m14 9 3 3-3 3', 1.5)
