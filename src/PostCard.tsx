import { youtubeParts } from '../supabase/functions/_shared/youtube.ts'
import { cn } from 'cn'
import { Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { PlatformMark } from '@/components/PlatformMark'
import { Postmark } from '@/components/Postmark'
import { isVideo, type Media, useMediaUrl } from './lib/media'
import { media, type Platform, STATUS, type Status, type Target } from './lib/types'
import { Note } from './ui'

export const StatusBadge = ({ status }: { status: Status }) =>
  <Badge className={cn('px-2.5 py-1 text-[13px] leading-none', STATUS[status].style)}>{STATUS[status].label}</Badge>

export function Thumb({ item, className = 'size-20', playable }: { item: Media; className?: string; playable?: boolean }) {
  const { url, renew } = useMediaUrl(item.storage_path)
  const box = cn('rounded-lg bg-muted object-cover outline-1 -outline-offset-1 outline-black/10', className)
  if (item.removed_at) return <span className={cn(box, 'grid place-items-center text-center text-xs text-muted-foreground')}>Deleted</span>
  if (!url) return <span className={cn(box, 'block min-w-14')} role="img" aria-label={item.alt_text || (isVideo(item) ? 'Video' : 'Photo')} />
  return isVideo(item)
    ? <video className={box} src={url} onError={renew} preload="metadata" muted controls={playable} aria-label={item.alt_text || 'Video'} />
    : <img className={box} src={url} onError={renew} alt={item.alt_text} loading="lazy" />
}

/** The text as the platform shows it. Only YouTube has a title of its own. */
export function Words({ platform, text }: { platform: Platform; text: string }) {
  const { title, description } = platform === 'youtube' ? youtubeParts(text) : { title: '', description: text }
  return (
    <>
      {title && <p className="max-w-[68ch] text-base font-semibold break-words">{title}</p>}
      {description && <p className="max-w-[68ch] leading-relaxed break-words whitespace-pre-line">{description}</p>}
    </>
  )
}

export const isLate = (t: Target) =>
  t.status === 'approved' && !t.by_hand && !!t.scheduled_at && Date.parse(t.scheduled_at) < Date.now() - 5 * 60_000

/** Everything that would be published, with nothing cut off. */
export function PostCard({ target: t, select, stamped, children }: { target: Target; select?: ReactNode; stamped?: boolean; children?: ReactNode }) {
  const items = media(t)
  const status = stamped ? 'approved' : t.status
  return (
    <article className="sheet grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 p-5 max-md:gap-x-4 max-md:p-4 md:grid-rows-[auto_1fr]"
      aria-label={`${t.accounts.name}: ${t.final_text.slice(0, 60) || 'no text'}`}>
      <div className="md:row-span-2"><Postmark at={t.scheduled_at} zone={t.accounts.brands.timezone} status={status} /></div>
      <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 max-md:content-center">
        {select}
        <PlatformMark platform={t.accounts.platform} />
        <p className="min-w-0 font-semibold break-words">{t.accounts.name}</p>
        <span className="md:ml-auto max-md:basis-full"><StatusBadge status={status} /></span>
      </header>
      <div className="min-w-0 space-y-3 max-md:col-span-2">
        {t.posts.title && <p className="text-sm break-words text-muted-foreground">Title, not published: {t.posts.title}</p>}
        <Words platform={t.accounts.platform} text={t.final_text} />
        {t.posts.link_url && t.accounts.platform === 'facebook' && <p className="text-sm break-all text-primary">{t.posts.link_url}</p>}
        {items.length > 0 && <div className="flex flex-wrap gap-2">{items.map(m => <Thumb key={m.id} item={m} className={items.length === 1 ? 'h-44 w-auto max-w-full' : 'size-28 max-md:size-20'} />)}</div>}
        {isLate(t) && <Note>Late: not sent yet. Check for a pause or an account that needs reconnecting.</Note>}
        {t.last_error && <Note tone="stop">{t.last_error}</Note>}
        {t.posts.created_by === 'claude' && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Sparkles className="size-3.5" aria-hidden />Drafted by Claude</p>
        )}
        {children}
      </div>
    </article>
  )
}

/** The short form, for a list of what comes next. */
export function PostRow({ target: t, children }: { target: Target; children?: ReactNode }) {
  const first = media(t).find(m => !m.removed_at)
  return (
    <article className="flex gap-3.5 px-4 py-4" aria-label={`${t.accounts.name}: ${t.final_text.slice(0, 60) || 'no text'}`}>
      <Postmark at={t.scheduled_at} zone={t.accounts.brands.timezone} status={t.status} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="flex items-center gap-1.5"><PlatformMark platform={t.accounts.platform} className="size-4" /><span className="truncate font-medium">{t.accounts.name}</span></p>
        <p className="line-clamp-2 text-sm break-words text-muted-foreground">{t.posts.title || t.final_text || 'No text'}</p>
        {isLate(t) && <p className="text-sm text-wait">Late: not sent yet. Check for a pause or an account that needs reconnecting.</p>}
        {children}
      </div>
      {first && <Thumb item={first} className="size-14" />}
    </article>
  )
}
