/** One post for one account, as the database hands it to a worker. */
export interface Job {
  id: string
  token: string
  platform: 'facebook' | 'instagram'
  is_test: boolean
  account_id: string
  platform_account_id: string
  text: string
  link_url: string | null
  container_id: string | null
  media: { path: string; mime_type: string; alt_text: string }[]
}

export type Prepared = { ready: true } | { ready: false; containerId: string; retryInSeconds: number }

export interface Platform {
  /** Everything before the post becomes public. Must be safe to repeat, and must not wait. */
  prepare(job: Job): Promise<Prepared>
  /** The one irreversible call. */
  publish(job: Job): Promise<{ postId: string }>
  /** Looks for a post whose outcome is unknown. Read-only. */
  find(job: Job): Promise<string | null>
}

/**
 * temporary: the platform clearly refused, trying later may work.
 * permanent: the platform clearly refused, trying again will not help.
 * unknown:   the post may have gone out.
 * The message is shown to the owner, so it must never contain a token or a URL with one.
 */
export class PlatformError extends Error {
  constructor(readonly kind: 'temporary' | 'permanent' | 'unknown', message: string) {
    super(message)
  }
}
