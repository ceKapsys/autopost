import type { Media } from './media'

export type Status = 'draft' | 'pending_approval' | 'approved' | 'publishing' | 'published' | 'failed' | 'needs_check' | 'cancelled'
export type Platform = 'facebook' | 'instagram' | 'linkedin'
export const PLATFORM: Record<Platform, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn' }
export type Account = { id: string; name: string; platform: Platform; status: string; is_test: boolean }

export type Target = {
  id: string
  post_id: string
  account_id: string
  final_text: string
  scheduled_at: string | null
  status: Status
  revision: number
  last_error: string | null
  /** LinkedIn only: the owner sends it with "Post now", and last pressed that at this time. */
  by_hand: boolean
  pressed_at: string | null
  accounts: Account & { brands: { id: string; name: string; timezone: string } }
  posts: { title: string; link_url: string | null; created_by: string; post_media: { position: number; media: Media }[] }
}
export const TARGET_COLUMNS = `id, post_id, account_id, final_text, scheduled_at, status, revision, last_error, by_hand, pressed_at,
  accounts!inner(id, name, platform, status, is_test, brands!inner(id, name, timezone)),
  posts!inner(title, link_url, created_by, post_media(position, media(id, storage_path, mime_type, alt_text, removed_at)))`

export const STATUS: Record<Status, { label: string; style: string }> = {
  draft: { label: 'Draft', style: 'bg-ink/[0.06] text-muted-foreground' },
  pending_approval: { label: 'Needs approval', style: 'bg-wait-soft text-wait' },
  approved: { label: 'Approved', style: 'bg-stamp-soft text-primary' },
  publishing: { label: 'Publishing', style: 'bg-stamp-soft text-primary' },
  published: { label: 'Published', style: 'bg-primary text-primary-foreground' },
  failed: { label: 'Failed', style: 'bg-stop-soft text-stop' },
  needs_check: { label: 'Check needed', style: 'bg-stop-soft text-stop' },
  cancelled: { label: 'Cancelled', style: 'bg-ink/[0.06] text-muted-foreground line-through' },
}
export const LOCKED: Status[] = ['publishing', 'published', 'needs_check']
export const media = (t: Target) =>
  [...t.posts.post_media].sort((a, b) => a.position - b.position).map(m => m.media)
