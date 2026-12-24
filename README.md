# PostPilot

A private, zero-cost scheduler and comment manager for the owner's own Facebook Pages and Instagram
professional accounts. Claude drafts through a connector; a person approves everything in the dashboard.

- [Setup](docs/SETUP.md)
- [Meta setup and visibility test](docs/META_SETUP.md)
- [Limits and platform facts](docs/LIMITS.md)

| Phase | State |
|---|---|
| 1. Foundation: database, security rules, login, dashboard shell | Built |
| 2. Scheduling with a mock platform | Built |
| 3. Facebook and Instagram publishing | Next, after the [Meta visibility test](docs/META_SETUP.md) |
| 4. Comments | Built, with test accounts |
| 5. MCP server | |
| 6. Deployment | |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dashboard at http://localhost:5173 |
| `npm test` | All tests, no Docker needed (real-stack tests are skipped) |
| `npm run test:stack` | Security tests against a running local Supabase (`npx supabase start`, needs Docker) |
| `npm run build` | Type-check and build the static site into `dist/` |

## How approval is enforced

Database triggers in `supabase/migrations/*_rules.sql` decide every status change, whichever route it takes.
Only a dashboard sign-in can approve. A token issued to an OAuth client such as Claude carries a `client_id`
and has no direct access to any table. The workers' secret key cannot approve either; the one exception is an
FAQ rule the owner has switched to auto-send, and the database rechecks that rule before sending.
Any edit removes the approval, and approving needs the revision shown on screen.

## How a post is published at most once

Every minute the database checks for due, approved posts and starts `publish-worker` only if there is work.
The steps are at the top of `supabase/migrations/*_scheduling.sql`. In short: one worker claims a post, records
that it is about to publish, publishes, then records the result. If the answer never arrives, the post becomes
"Check needed". The worker then only looks for it, and only a person can decide to send it again.

Test accounts publish nowhere. These words in a post's text make a test account misbehave: `[mock:temporary]`,
`[mock:permanent]`, `[mock:lost]` (published, but no answer) and `[mock:silent]` (not published, no answer).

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
