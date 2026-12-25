/**
 * RecapCard, from https://motion-brew.com/components/recap-card
 *
 * MIT License, Copyright (c) 2026 Md Eftakher. Free for personal and
 * commercial use: copy it, change it, ship it.
 *
 * Changed for PostPilot: our colours and type, no milestone badges, numbers that lead to a page, and
 * room under the sentence.
 */

import { cn } from 'cn'
import { animate, motion, useInView, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react'
import * as React from 'react'
import { Link } from 'react-router'
import type { AnimatedIcon } from './icons'

/** A number inside the sentence, set in a chip that counts up. */
export type RecapStat = { value: number; suffix?: string; icon?: AnimatedIcon; to?: string }
export type RecapPart = string | RecapStat

const EASE = [0.22, 1, 0.36, 1] as const
const format = (n: number) => Math.round(n).toLocaleString('en')

function StatChip({ stat, run, still, delay }: { stat: RecapStat; run: boolean; still: boolean; delay: number }) {
  const value = useMotionValue(still ? stat.value : 0)
  const [text, setText] = React.useState(() => format(still ? stat.value : 0))
  const [playing, setPlaying] = React.useState(false)
  useMotionValueEvent(value, 'change', v => setText(format(v)))

  React.useEffect(() => {
    if (!run) return
    if (still) return value.set(stat.value)
    const controls = animate(value, stat.value, { duration: 0.9, delay, ease: EASE })
    const on = window.setTimeout(() => setPlaying(true), delay * 1000)
    const off = window.setTimeout(() => setPlaying(false), delay * 1000 + 900)
    return () => { controls.stop(); window.clearTimeout(on); window.clearTimeout(off) }
  }, [run, still, stat.value, delay, value])

  const className = 'relative inline-flex h-9 -translate-y-px items-center gap-1.5 rounded-lg bg-ink/[0.06] px-2.5 align-middle text-[0.95em] font-semibold whitespace-nowrap text-ink'
  const inside = (
    <>
      {stat.icon && <stat.icon className="size-[18px] text-primary" active={playing} />}
      <span aria-hidden className="tabular-nums">{text}{stat.suffix}</span>
      {/* The final number, for screen readers. */}
      <span className="sr-only">{format(stat.value)}{stat.suffix}</span>
    </>
  )
  return stat.to
    ? <Link to={stat.to} className={cn(className, 'transition-colors after:absolute after:-inset-1 hover:bg-stamp-soft hover:text-primary')}>{inside}</Link>
    : <span className={className}>{inside}</span>
}

/** A card that reads like a sentence. Its numbers count up the first time it is seen. */
export function RecapCard({ title, parts, children, className }: {
  title: string; parts: RecapPart[]; children?: React.ReactNode; className?: string
}) {
  const ref = React.useRef<HTMLElement>(null)
  const still = !!useReducedMotion()
  const shown = useInView(ref, { once: true }) || still
  let stats = 0
  return (
    <motion.section ref={ref} aria-label={title} initial={still ? false : { opacity: 0, y: 12 }} animate={shown ? { opacity: 1, y: 0 } : undefined}
      transition={{ duration: 0.45, ease: EASE }} className={cn('bg-card', className)}>
      <h2 className="px-6 pt-5 text-sm font-medium text-muted-foreground max-md:px-4">{title}</h2>
      <p className="mt-1 px-6 pb-5 text-[22px] leading-[1.9] max-md:px-4 text-pretty text-muted-foreground max-md:text-xl">
        {parts.map((p, i) => typeof p === 'string' ? <span key={i}>{p}</span>
          : <StatChip key={i} stat={p} run={shown} still={still} delay={0.1 + stats++ * 0.1} />)}
      </p>
      {children}
    </motion.section>
  )
}
