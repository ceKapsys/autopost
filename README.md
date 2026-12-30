# PostPilot

A private, zero-cost scheduler and comment manager for the owner's own Facebook Pages, Instagram professional
accounts, LinkedIn profile and YouTube channels. Claude drafts through a connector; a person approves everything in the dashboard.

- [Setup](docs/SETUP.md)
- [Connect Facebook and Instagram](docs/META_SETUP.md)
- [Connect LinkedIn](docs/LINKEDIN_SETUP.md)
- [Connect YouTube](docs/YOUTUBE_SETUP.md)
- [Connect Claude and set up the four tasks](docs/DUET_SETUP.md)
- [Ads, through Meta's own connector](docs/ADS_SETUP.md)
- [Runbook: weekly routine, emergencies, restoring](docs/RUNBOOK.md)
- [Limits and platform facts](docs/LIMITS.md)

| Phase | State |
|---|---|
| 1. Foundation: database, security rules, login, dashboard shell | Built |
| 2. Scheduling with a mock platform | Built |
| 3. Facebook, Instagram, LinkedIn and YouTube | Built, tested against stand-ins for the platforms |
| 4. Comments | Built for Facebook and Instagram. LinkedIn does not allow it, and it is not built for YouTube |
| 5. MCP server for Claude | Built, tested with the official MCP client; not yet with Claude itself |
| 6. Deployment | Built and tested locally; the steps are in [Setup](docs/SETUP.md) |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dashboard at http://localhost:5173 |
| `npm test` | All tests, no Docker needed (real-stack tests are skipped) |
| `npm run test:stack` | Security tests against a running local Supabase (`npx supabase start`, needs Docker) |
| `npm run check -- https://YOUR-SITE` | Checks the live site and project from outside; needs no password |
| `npm run backup` | Saves everything except tokens to a folder in your home directory |
| `npm run restore -- FILE` | Sends a backup to a new, empty project |
| `npm run build` | Type-check and build the static site into `dist/` |

## How approval is enforced

Database triggers in `supabase/migrations/*_rules.sql` decide every status change, whichever route it takes.
Approving needs a dashboard sign-in, or the owner's answer to a form in a Claude chat (see [What Claude can
do](#what-claude-can-do)). A token issued to an OAuth client such as Claude carries a `client_id` and has no direct
access to any table. The workers' secret key cannot approve either; the one exception is an
FAQ rule the owner has switched to auto-send, and the database rechecks that rule before sending.
Any edit removes the approval, and approving needs the revision shown on screen.

## How a post is published at most once

Every minute the database checks for due, approved posts and starts `publish-worker` only if there is work.
The steps are at the top of `supabase/migrations/*_scheduling.sql`. In short: one worker claims a post, records
that it is about to publish, publishes, then records the result. If the answer never arrives, the post becomes
"Check needed". The worker then only looks for it, and only a person can decide to send it again.

LinkedIn forbids automatic posting, so the timer never sends there. An approved LinkedIn post waits until the owner
presses **Post now**, which counts for one hour. A trigger lets only a dashboard sign-in set that.

A YouTube video goes up as private, and publishing only makes that same video public. Doing that twice changes nothing, so
a lost answer there is tried again.

Test accounts publish nowhere. These words in a post's text make a test account misbehave: `[mock:temporary]`,
`[mock:permanent]`, `[mock:lost]` (published, but no answer) and `[mock:silent]` (not published, no answer).

## How long files are kept

A photo or video stays for as long as a post that uses it is not out, in every state: waiting, approved, held or failed.
It is deleted one day after the last of them is published. The day is there because Instagram and Facebook fetch the file
themselves. Files of cancelled posts, and files never used, go after 7 days. The post's text and link stay.

## How comments are answered

Every 10 minutes `comments-sync` collects new comments and the database sorts them with keyword lists in Bangla,
Banglish and English. An FAQ rule can suggest its fixed text; everything else waits for a person or for Claude.
`reply-worker` sends approved replies with the same at-most-once steps as posts.

A reply goes out without a click only if `private.may_auto_send` in `supabase/migrations/*_comments.sql` agrees,
both when it is approved and when it is sent. All of these must hold:

- the rule is on, has "Send without asking me" on, still matches, and its text is unchanged
- nothing is paused, and the comment is not flagged, a complaint, sensitive or spam
- the comment is under 24 hours old and its author is known
- the hourly limit and the limit per person per post are not reached
- in sensitive mode, every word of the comment is on a short list of harmless words or is a keyword of the rule

For a sensitive comment, the only text a rule or Claude can suggest is the brand's invitation to write privately.
Keyword lists make mistakes in both directions, so they only decide what waits, never what is true. To change
them, edit `private.category_words` in the Supabase SQL Editor.

Pausing stops all posts and replies. Collecting comments continues, because it only reads.

## How accounts are connected

`supabase/functions/connect` sends the owner to Facebook, LinkedIn or Google to sign in, and exchanges the answer for keys. They
go straight into Supabase Vault, encrypted, and only the workers can read them. The browser, Claude, the logs and the
backups never see one. The adapters are in `supabase/functions/_shared`: `facebook.ts`, `instagram.ts`, `linkedin.ts`.
`supabase/tests/fake.ts` stands in for both platforms in the tests, and answers as their documentation describes.

## How the dashboard is put together

It is made for a computer first: the menu is on the left, posts and replies wait side by side, and a post is written next to
its preview. On a phone the menu moves to the bottom and everything runs in one column.

- `src/components/ui` holds [shadcn/ui](https://ui.shadcn.com) components, `src/components/motion` holds
  [Motion Brew](https://motion-brew.com) components. Both are MIT-licensed copies that belong to this project now; the
  changes are noted at the top of each Motion Brew file.
- All colours, corners and the card shadow are set at the top of `src/index.css`.
- `src/components/Postmark.tsx` is the round mark on every post. It shows when the post goes out and how far it has come:
  dashed waits for you, a double ring is approved, filled is published, red needs a look.
- Movement is switched off for people whose device asks for less of it.

## Public pages

`privacy.html`, `terms.html` and `data-deletion.html` are plain files served at `/privacy`, `/terms` and `/data-deletion`.
Keep them true: a change to what is stored, for how long, or who handles it needs a change there too.

## What Claude can do

`supabase/functions/mcp` is a remote MCP server (official TypeScript SDK, Streamable HTTP). It has seventeen
tools: six read, nine save drafts, times, files or flags, and two approve or hold a post. Sign-in goes through
Supabase Auth.

The function holds no key that could do more. It passes Claude's own token to the database, where the `mcp_*`
functions in `supabase/migrations` are the only thing that token can use. What they write is always
pending approval. Disconnecting Claude in Settings works at once.

**Photos and videos.** Claude gives a public web address, or sends a file through a link that takes one file and works for
2 hours. See [Attaching media from an MCP client](#attaching-media-from-an-mcp-client).

**Approving in a chat.** Off until the owner turns it on in Settings. `approve_post` then makes Claude's app show the owner a
form with everything that would go out. Only the answer "approve" leads to an approval, once, within 15 minutes, and only
if the post did not change meanwhile. A scheduled run has nobody to show the form to, so it approves nothing. The database
cannot see the form itself: it relies on Claude's app to report the answer truthfully. `hold_post` always works, because
it only makes a post wait. Nothing can publish or send, and replies are approved in the dashboard only.

`supabase/tests/mcp.test.ts` proves that no call can approve alone, publish or send: through every tool with hostile
input, through every database function a signed-in token can reach, and against the triggers with all other
protections removed. A new database function fails that test until someone adds it there on purpose.

## Attaching media from an MCP client

Each version of a post, one for each account, has its own list of photos and videos in order. A file goes to a brand's
library first, and is then attached. Nothing here approves or publishes: a changed list removes the approval, and every
post still waits for the owner's approval.

**1. Ask for a place.** `size_bytes` is the exact size of the file. `sha256` is optional: with it a damaged file is refused,
and a file the brand already has is not sent twice.

```json
request_media_upload
{ "brand_id": "BRAND", "filename": "offer.jpg", "mime_type": "image/jpeg", "size_bytes": 482133,
  "sha256": "9f2c…", "idempotency_key": "eid-offer-photo-1" }
```

The answer has `media_id`, `status` "pending", `upload_url`, `headers`, `expires_at`, and the next step written as a `command`.

**2. Send the file itself**, not a form, to `upload_url`:

```bash
curl --fail-with-body -T offer.jpg -H 'content-type: image/jpeg' 'UPLOAD_URL'
```

**3. Confirm.** The function reads the file and decides by its content, never by its name or stated type.

```json
confirm_media_upload
{ "media_id": "MEDIA" }
```

`status` is now "ready", with the real type, size, width, height, length of a video and a `preview_url` for an hour. Or it is
"rejected" with a `rejection_reason`: the file is deleted, and a new try needs a new `idempotency_key`.

A file with a public address takes one step instead of three:

```json
import_media_from_url
{ "brand_id": "BRAND", "url": "https://shop.example.com/offer.jpg", "idempotency_key": "eid-offer-photo-1" }
```

**4. Attach**, when creating a post or later. The order of the list is the order on the post.

```json
update_post_draft
{ "post_id": "POST", "revision": 3,
  "versions": [{ "account_id": "ACCOUNT", "media": [{ "media_id": "MEDIA", "alt_text": "A red box" }] }] }
```

| `media` | Effect |
|---|---|
| Left out | The files stay as they are |
| A list | Replaces the whole list: use it to add, reorder or remove |
| `[]` | Removes every file |

`get_calendar` returns each version's `media` with a `preview_url`, and `still_needs` says exactly what is missing, such as
"Photo 2 is 600 × 1200, too tall for Instagram". A file that does not fit the platform is saved with the draft, but the
version cannot be approved until it does. `list_media` shows a brand's library and which posts use each file.
`delete_media` refuses while a scheduled or published post uses the file, and names those posts.

| Limit | Value |
|---|---|
| Photos | JPEG, PNG or WebP, 15 MB and 16.8 megapixels. Stored as JPEG, 1,440 pixels wide at most |
| Videos | MP4 or MOV with H.264 or HEVC, 50 MB, 3 seconds to 15 minutes. LinkedIn takes MP4 only |
| Files on a version | Instagram: 10, photos and videos mixed. Facebook: photos or 1 video. LinkedIn: 20 photos or 1 video. YouTube: 1 video. Claude attaches 10 at most |
| Instagram photo shape | 4:5 to 1.91:1. `crop_for_instagram` makes a cropped copy |
| New files | 60 an hour for each brand, and none once 80% of the free storage is used |
| Not confirmed / never used | Deleted after 24 hours / 7 days |

The numbers and their sources are in `supabase/functions/_shared/limits.ts`. The database keeps the same ones in
`private.limits()` and has the last word; a test fails when they differ.

**How files are kept safe.** Both storage buckets are private. Every link opens one file for a limited time: 2 hours to
send, 1 hour to look, 6 hours for a platform to fetch. Claude may store a file only under the name the database gave out,
and a file of another brand looks the same as one that does not exist. `import_media_from_url` opens https addresses only,
looks up where the name leads and refuses private networks, does so again after each of at most 3 redirects, stops at the
size limit or after 60 seconds, and sends no cookie or password. One gap stays: a name could change between that look
and the download, because an Edge Function cannot fix a download to one address.

## Deployment

Every change on `main` is tested and then deployed by `.github/workflows/deploy.yml`. Setup is in step 7 of
[docs/SETUP.md](docs/SETUP.md).

## Backups

`npm run backup` signs in with the dashboard login and saves one consistent copy of the data, plus photos and videos
that are not saved yet. Tokens are never included. Restoring takes a second step in the SQL Editor, so a stolen
sign-in cannot do it alone, and works only in an empty project. Nothing comes back approved and everything is paused,
because a post may have gone out after the backup was made. The code is in `scripts/` and
`supabase/migrations/*_operations.sql`. A new table fails `supabase/tests/operations.test.ts` until someone decides
whether to back it up.
