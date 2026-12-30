import { cn } from 'cn'
import { type Platform, PLATFORM } from '@/lib/types'

/** Says at a glance which platform an account is on. Drawn in the text colour, so that colour keeps meaning status. */
export function PlatformMark({ platform, className }: { platform: Platform; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={PLATFORM[platform]} className={cn('size-[18px] shrink-0 text-muted-foreground', className)}
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx={platform === 'instagram' ? 5.5 : 4} />
      {platform === 'facebook' && <path d="M16 8h-1.2A1.8 1.8 0 0 0 13 9.8V21M10 13.2h5.2" />}
      {platform === 'instagram' && <><circle cx="12" cy="12" r="3.7" /><path d="M16.8 7.2h.01" /></>}
      {platform === 'youtube' && <path d="M10 8.7v6.6l5.4-3.3z" />}
      {platform === 'linkedin' && <path d="M8 11v5.5M8 7.5v.01M12 16.5V11M12 13.4a2.3 2.3 0 0 1 4.6 0v3.1" />}
    </svg>
  )
}
