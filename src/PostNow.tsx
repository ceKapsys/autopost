import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { run, supabase } from './lib/supabase'
import type { Target } from './lib/types'
import { useAction } from './lib/useAction'
import { ErrorNote } from './ui'

/** LinkedIn's rules forbid automatic posting, so the owner sends each LinkedIn post by pressing this. */
export function PostNow({ target: t, reload }: { target: Target; reload: () => Promise<void> }) {
  const { busy, error, act } = useAction()
  if (!t.by_hand || t.status !== 'approved') return null
  const press = () => act(async () => {
    await run(supabase.rpc('post_now', { p_target: t.id, p_revision: t.revision }))
    await new Promise(r => setTimeout(r, 6000)) // it is sent in the background
    await reload()
  })
  return (
    <>
      <Button disabled={busy} onClick={() => void press()}><Send aria-hidden />{busy ? 'Posting…' : 'Post now'}</Button>
      {t.pressed_at && !busy && <p className="text-sm text-muted-foreground">You pressed Post now, but it is not out yet. It goes out within about a minute.</p>}
      {error && <ErrorNote text={error} />}
    </>
  )
}
