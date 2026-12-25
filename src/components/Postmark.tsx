import { cn } from 'cn'
import { motion, useReducedMotion } from 'motion/react'
import { formatInZone } from '@/lib/time'
import type { Status } from '@/lib/types'

const RING: Record<Status, string> = {
  draft: 'border-dashed border-ink/40 text-muted-foreground',
  pending_approval: 'border-dashed border-wait text-wait',
  approved: 'border-primary text-primary',
  publishing: 'border-primary text-primary',
  published: 'border-primary bg-primary text-primary-foreground',
  failed: 'border-stop text-stop',
  needs_check: 'border-stop text-stop',
  cancelled: 'border-dashed border-ink/25 text-muted-foreground line-through',
}
const STAMPED: Status[] = ['approved', 'publishing', 'published']

/**
 * The round mark on every post: when it goes out, and how far it has come. A dashed ring still waits for you, a double
 * ring is approved, a filled one is out, and red needs a look. It is pressed on when a post is approved.
 */
export function Postmark({ at, zone, status }: { at: string | null; zone: string; status: Status }) {
  const still = useReducedMotion()
  const stamped = STAMPED.includes(status)
  const [date = '', time = ''] = at ? formatInZone(at, zone).split(', ') : []
  const [day, ...rest] = date.split(' ')
  return (
    <motion.div key={stamped ? 'stamped' : 'open'} initial={stamped && !still ? { scale: 1.35, opacity: 0, rotate: -16 } : false}
      animate={{ scale: 1, opacity: 1, rotate: stamped ? -6 : 0 }} transition={{ type: 'spring', stiffness: 520, damping: 26 }}
      className={cn('relative grid size-[74px] shrink-0 place-items-center rounded-full border-[1.5px] text-center leading-none tabular-nums', RING[status])}>
      {stamped && <span aria-hidden className="absolute inset-[2px] rounded-full border border-current opacity-45" />}
      {at ? (
        <>
          <span className="sr-only">{formatInZone(at, zone)}</span>
          <span aria-hidden className="grid w-full justify-items-center text-[11px]">
            <span>{day}</span>
            <span className="my-1 w-[78%] border-y border-current/35 py-[3px] text-xs leading-[14px] font-semibold whitespace-nowrap">{time}</span>
            <span>{rest.join(' ')}</span>
          </span>
        </>
      ) : <span className="px-2 text-xs leading-tight">No time set</span>}
    </motion.div>
  )
}
