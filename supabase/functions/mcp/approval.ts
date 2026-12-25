import { ToolError } from '../_shared/rpc.ts'

/** What mcp_ask_approval gives back: exactly what would go out. */
export interface Question {
  question_id: string; title: string; link_url: string | null
  versions: { account: string; platform: string; text: string; local_time: string; timezone: string; now: boolean; by_hand: boolean }[]
  photos_and_videos: { kind: string; description: string; link: string | null }[]
}

const NAMES: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn' }
const MOST = 3900 // Claude shows 4,000 characters at most

/** The text of the form. The owner must see everything that would be published, so nothing is cut off. */
export function formText(q: Question): string {
  const parts = ['Approve this post?']
  const texts = new Set(q.versions.map(v => v.text))
  for (const v of q.versions) {
    const time = v.by_hand ? `${v.local_time}, after you press "Post now" in the dashboard`
      : v.now ? 'at once' : `${v.local_time} (${v.timezone})`
    parts.push(`${NAMES[v.platform] ?? v.platform}: ${v.account}\nGoes out: ${time}` + (texts.size > 1 ? `\n\n${v.text}` : ''))
  }
  if (texts.size === 1) parts.push(q.versions[0].text)
  if (q.link_url && q.versions.some(v => v.platform === 'facebook')) parts.push(`Link: ${q.link_url}`)
  parts.push(q.photos_and_videos.length
    ? q.photos_and_videos.map((m, i) => `${i + 1}. ${m.kind}: ${m.description || 'no description'}${m.link ? `\n${m.link}` : ''}`).join('\n')
    : 'No photos or videos.')
  const text = parts.filter(Boolean).join('\n\n')
  if (text.length > MOST) {
    throw new ToolError('This post is too long to show in one form. Ask for one version at a time with version_ids, or ask the owner to approve in the dashboard.')
  }
  return text
}
