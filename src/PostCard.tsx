import type { ReactNode } from 'react'
import { type Media, mediaUrl } from './lib/media'
import { formatInZone } from './lib/time'
import { media, PLATFORM, STATUS, type Status, type Target } from './lib/types'

export function Badge({ status }: { status: Status }) {
  const s = STATUS[status]
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-sm font-medium ${s.style}`}>{s.label}</span>
}

export function Thumb({ item, className = 'size-20' }: { item: Media; className?: string }) {
  const box = `${className} rounded-lg border border-line bg-page object-cover`
  if (item.removed_at) return <span className={`${box} grid place-items-center text-center text-xs text-muted`}>Deleted</span>
  return item.mime_type === 'video/mp4'
    ? <video className={box} src={mediaUrl(item.storage_path)} preload="metadata" muted controls={!className.includes('size-')} aria-label={item.alt_text || 'Video'} />
    : <img className={box} src={mediaUrl(item.storage_path)} alt={item.alt_text} loading="lazy" />
}

export const isLate = (t: Target) =>
  t.status === 'approved' && !t.by_hand && !!t.scheduled_at && Date.parse(t.scheduled_at) < Date.now() - 5 * 60_000

/** Everything that would be published, with nothing cut off. */
export function PostCard({ target: t, select, children }: { target: Target; select?: ReactNode; children?: ReactNode }) {
  const items = media(t)
  return (
    <article className="card space-y-3" aria-label={`${t.accounts.name}: ${t.final_text.slice(0, 60) || 'no text'}`}>
      <header className="flex items-start gap-3">
        {select}
        <div className="min-w-0 flex-1">
          <p className="font-medium break-words">{t.accounts.name}</p>
          <p className="text-sm text-muted">
            {PLATFORM[t.accounts.platform]} · {t.scheduled_at ? formatInZone(t.scheduled_at, t.accounts.brands.timezone) : 'No time set'}
            {t.posts.created_by === 'claude' && ' · drafted by Claude'}
          </p>
        </div>
        <Badge status={t.status} />
      </header>
      {t.posts.title && <p className="text-sm break-words text-muted">Title, not published: {t.posts.title}</p>}
      {t.final_text && <p className="break-words whitespace-pre-line">{t.final_text}</p>}
      {t.posts.link_url && t.accounts.platform === 'facebook' && (
        <p className="break-all text-sm text-brand">{t.posts.link_url}</p>
      )}
      {items.length > 0 && <div className="flex flex-wrap gap-2">{items.map(m => <Thumb key={m.id} item={m} />)}</div>}
      {isLate(t) && <p className="text-wait">Late: not sent yet. Check for a pause or an account that needs reconnecting.</p>}
      {t.last_error && <p className="text-stop">{t.last_error}</p>}
      {children}
    </article>
  )
}
