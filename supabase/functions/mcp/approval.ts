import { ToolError } from '../_shared/rpc.ts'
import { youtubeParts } from '../_shared/youtube.ts'

/** What mcp_ask_approval gives back: exactly what would go out. */
export interface Question {
  question_id: string; title: string; link_url: string | null
  versions: {
    account: string; platform: string; text: string; local_time: string; timezone: string; now: boolean; by_hand: boolean
    media: { media_id: string; kind: string; alt_text: string; preview_url: string | null }[]
  }[]
}

const NAMES: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube' }
const MOST = 3900 // Claude shows 4,000 characters at most

/** The text of the form. The owner must see everything that would be published, so nothing is cut off. */
export function formText(q: Question): string {
  if (q.versions.some(v => v.media.some(m => !m.preview_url))) {
    throw new ToolError('The photos could not be shown right now. Try again later, or ask the owner to approve in the dashboard.')
  }
  const parts = ['Approve this post?']
  const texts = new Set(q.versions.map(v => v.text))
  const files = (v: Question['versions'][number]) => v.media.length
    ? v.media.map((m, i) => `${i + 1}. ${m.kind}: ${m.alt_text || 'no description'}\n${m.preview_url}`).join('\n')
    : 'No photos or videos.'
  const shown = new Set(q.versions.map(files))
  for (const v of q.versions) {
    const time = v.by_hand ? `${v.local_time}, after you press "Post now" in the dashboard`
      : v.now ? 'at once' : `${v.local_time} (${v.timezone})`
    parts.push(`${NAMES[v.platform] ?? v.platform}: ${v.account}\nGoes out: ${time}` + (v.platform === 'youtube' ? `\nTitle on YouTube: ${youtubeParts(v.text).title}` : '')
      + (texts.size > 1 ? `\n\n${v.text}` : '')
      + (shown.size > 1 ? `\n\n${files(v)}` : ''))
  }
  if (texts.size === 1) parts.push(q.versions[0].text)
  if (q.link_url && q.versions.some(v => v.platform === 'facebook')) parts.push(`Link: ${q.link_url}`)
  if (shown.size === 1) parts.push(...shown)
  const text = parts.filter(Boolean).join('\n\n')
  if (text.length > MOST) {
    throw new ToolError('This post is too long to show in one form. Ask for one version at a time with version_ids, or ask the owner to approve in the dashboard.')
  }
  return text
}
