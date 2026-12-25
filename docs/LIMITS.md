# Limits and platform facts

Checked **24 December 2026** against official pages unless a row says otherwise.
Re-check before Phase 3. The Claude rows were checked again for Phase 5, and the hosting and Supabase rows for Phase 6,
on the same day.

Status: **Confirmed** = stated in official docs. **Conflict** = official pages disagree.
**Unconfirmed** = no official statement; needs a real test.

## Decision

On 25 December 2026 the owner said PostPilot will serve **several businesses, all their own**. Vercel Hobby is for
personal use only, so the dashboard moves to **Cloudflare Workers** (static files, free). The steps are in the
[runbook](RUNBOOK.md#move-to-cloudflare). Until then it stays on Vercel, chosen on 24 December for personal use.

## Hosting

| Fact | Status | Source | Effect |
|---|---|---|---|
| Vercel Hobby: "You shall only use the Services under a Hobby plan for your personal or non-commercial use." | Confirmed | [Terms, section 4](https://vercel.com/legal/terms) | Not usable for a business deployment |
| The fair-use page (updated 2026-12-15) no longer states that rule; it lists usage only (100 GB transfer/month) | Confirmed | [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) | Rely on the Terms, not this page |
| Going over a Hobby limit pauses the site; it is not charged | Confirmed | [Hobby plan](https://vercel.com/docs/plans/hobby), [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) | No surprise bill |
| New projects start with "Standard Protection", which "protects all domains except production domains" | Confirmed | [Deployment protection](https://vercel.com/docs/deployment-protection) | Use the main address; `npm run check` confirms it opens without a Vercel login |
| Environment values apply only to the next deployment | Confirmed | [Environment variables](https://vercel.com/docs/environment-variables) | Deploy again after changing one |
| The Supabase integration adds `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_` copies of both, plus the database password and secret keys | Confirmed 25 December 2026 | [Integration](https://supabase.com/docs/guides/integrations/vercel-marketplace), [listing](https://vercel.com/marketplace/supabase) | The build reads only the address and the public key |
| Databases made through the integration are billed by Vercel, at Supabase's own prices, from $0 | Confirmed 25 December 2026; whether a card is asked for is not stated | Same pages | Choose the $0 plan |
| GitHub Actions on standard runners are free in public repositories | Confirmed 25 December 2026 | [Billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) | Deploys cost nothing while the repository is public |
| A Vercel token can be limited to one project | Confirmed 25 December 2026 | [Access tokens](https://vercel.com/docs/accounts/access-tokens) | A leaked deploy token could reach only this project |
| Hobby refuses commits by other authors in private repositories; public ones are not limited | Confirmed 25 December 2026; whether this covers command-line deploys is not stated | [Git](https://vercel.com/docs/git) | Keep the repository public |
| Hobby can roll back only to the previous deployment | Confirmed | [Rollback](https://vercel.com/docs/cli/rollback) | In the runbook |
| Whether the CLI skips files listed in `.gitignore` | Unconfirmed; not stated | [Build features](https://vercel.com/docs/builds/build-features) | Backups are saved outside the project folder, so they can never be uploaded |
| Hobby content may be used for AI model training unless opted out in settings | Confirmed | [Terms, section 3](https://vercel.com/legal/terms) | Opt out if Vercel is chosen |
| Cloudflare's self-serve agreement allows companies and other entities; no non-commercial restriction found for free services | Confirmed (no restriction found) | [Terms](https://www.cloudflare.com/terms/) | Usable for business |
| Cloudflare's plans page describes Free as "for personal or hobby projects that aren't business-critical" | Confirmed; reads as positioning, not a term of use | [Plans](https://www.cloudflare.com/plans/) | Accept that Free has no uptime promise |
| "For new static sites and CLI deployments, use Workers Static Assets" instead of Pages | Confirmed 25 December 2026 | [Direct upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) | Start on Workers, so there is no second move |
| Workers: "Requests to static assets are free and unlimited"; 20,000 files, 25 MiB each | Confirmed 25 December 2026 | [Billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [limits](https://developers.cloudflare.com/workers/platform/limits/) | The dashboard has about 20 files and no server code |
| `workers.dev` addresses are "intended for personal or hobby projects that aren't business-critical" | Confirmed 25 December 2026; advice, not a ban | [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) | Fine for a private dashboard: posts are sent by Supabase even if it is down. Your own domain can be added later |
| A custom domain on a Worker gets its DNS record and certificate automatically | Confirmed 25 December 2026; the price is not stated on the page | [Custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) | Use a name on a domain you already have there. Stop if it shows a price |
| Whether a deploy keeps a domain that was added in the dashboard | Not stated; Wrangler 4.177.0's code changes only domains listed in `wrangler.jsonc` | Same page, and the tool's source | Leave domains out of `wrangler.jsonc` |
| Whether a card is needed for the free plan | Not stated | [Create account](https://developers.cloudflare.com/fundamentals/account/create-account/) | Stop if one is demanded |
| Removing Vercel's Supabase integration "deletes every project still in the Vercel-managed organization" | Confirmed 25 December 2026 | [Transfer](https://supabase.com/docs/guides/platform/project-transfer/vercel-marketplace) | Transfer the database first |
| A transfer keeps the address, keys, users, files, functions and cron jobs; no downtime on the same plan | Confirmed 25 December 2026; Vault and the OAuth client are not mentioned | [What changes](https://supabase.com/docs/guides/platform/project-transfer/what-changes) | Run the check and test Claude afterwards |
| Pages Free: 500 builds/month, 20,000 files, 25 MiB per file | Confirmed | [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) | Ample for a static dashboard |

## Supabase Free

| Fact | Status | Source | Effect |
|---|---|---|---|
| 500 MB database, 1 GB file storage, 5 GB egress + 5 GB cached egress, 500,000 function calls, 50,000 monthly users, 2 projects | Confirmed | [Billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [Pricing](https://supabase.com/pricing) | Storage is the tightest limit |
| Maximum upload is 50 MB per file | Confirmed | [File limits](https://supabase.com/docs/guides/storage/uploads/file-limits) | Reels and videos must be 50 MB or less |
| Edge Functions: 150 s wall clock, 2 s CPU, 256 MB memory | Confirmed | [Function limits](https://supabase.com/docs/guides/functions/limits) | Never wait for Instagram processing inside a call |
| Functions cannot serve HTML on the default domain | Confirmed | [Function limits](https://supabase.com/docs/guides/functions/limits) | The OAuth consent page lives in the static frontend |
| Paused after low "user database activity" over 7 days; warning email about a week before; restorable for 1 year | Confirmed | [Pausing](https://supabase.com/docs/guides/platform/free-project-pausing) | See the next row |
| Whether `pg_cron` alone counts as activity | Unconfirmed | No official statement found | Comment sync makes real API requests every 10 minutes, which should count; no guarantee |
| No automatic backups; logs kept 1 day | Confirmed | [Pricing](https://supabase.com/pricing) | Own backup script and `audit_log` are required |
| Free users are told to export their data themselves; a database backup does not include Storage files | Confirmed | [Backups](https://supabase.com/docs/guides/platform/backups) | `npm run backup` saves both |
| Over the 500 MB database quota, requests can be refused with status 402. At 95% of the 2 GB disk, the database becomes read-only | Confirmed | [Database size](https://supabase.com/docs/guides/platform/database-size) | The dashboard warns at 70% |
| Function calls count "regardless of the response status code" | Confirmed | [Invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) | Strangers' refused calls count too, so Supabase's figure can be higher than ours |
| File storage, data transfer and function calls are counted for the "entire organization, independent of how many projects" are in it; the database size is per project. Two projects may be active, not counting paused ones | Confirmed 25 December 2026 | [Billing](https://supabase.com/docs/guides/platform/billing-on-supabase) | Another active project uses up the same limits, and the dashboard cannot see it. Look at Supabase's own usage page |
| Data transfer is shown only in Supabase | Confirmed | [Usage page](https://supabase.com/dashboard/org/_/usage) | Linked from the dashboard's usage page |
| Cron runs from every second to yearly; up to 8 jobs at once | Confirmed | [Cron](https://supabase.com/docs/guides/cron) | One-minute check is fine |
| `pg_net` is in beta, asynchronous, 2 s default timeout, responses kept 6 hours | Confirmed | [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net) | Treat a call as a nudge; the database row is the source of truth |
| Request headers wait in a table that any database login role can read until `pg_net` sends them | Confirmed | [Scheduling functions](https://supabase.com/docs/guides/functions/schedule-functions) | The timer sends a separate worker-only secret, never the project's secret key |
| Vault encrypts secrets at rest | Confirmed; docs name no plan limit | [Vault](https://supabase.com/docs/guides/database/vault) | Store Meta tokens there |
| OAuth 2.1 server is in **beta**, on all plans, no separate charge | Confirmed | [OAuth server](https://supabase.com/docs/guides/auth/oauth-server/getting-started), [MCP auth](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) | Usable for the MCP server |
| OAuth clients receive a normal user token, marked with a `client_id` claim | Confirmed | [Token security](https://supabase.com/docs/guides/auth/oauth-server/token-security) | See "Security consequence" below |
| Access tokens last 1 hour and are renewed; custom scopes are not supported | Confirmed | [OAuth flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows) | The database, not a scope, limits what Claude can do |
| An OAuth client's token is refused for changing the password or email, adding a second factor, or approving another app | Not documented; tested on the local stack | `supabase/tests/stack.test.ts` | Claude's token cannot take over the owner's login |
| Tokens are issued for `authenticated`, not for one server's address, although the MCP specification asks servers to check that a token was issued for them | Confirmed gap | [Token security](https://supabase.com/docs/guides/auth/oauth-server/token-security), [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) | The server accepts only a token that belongs to a registered client with a live session. Claude is the only registered client |

### Security consequence

Claude's connector token represents the owner's own login. Without extra rules it could call the
Supabase data API directly and skip our MCP tools. Leaving out an "approve" tool is therefore not enough.
Approve, publish and send must reject any token that has a `client_id` claim, inside the database.
The Phase 5 tests attack the data API directly as well as the MCP endpoint, and all of those calls are refused.

## Meta

| Fact | Status | Source | Effect |
|---|---|---|---|
| Latest Graph API is v27.0 (4 November 2026) | Confirmed | [Changelog](https://developers.facebook.com/documentation/development/graph-api/changelog) | Pin v27.0 in one constant |
| Data made while an app is in Development mode, "such as test posts, can only be seen by role users" | Confirmed | [App modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes) | The app must be published before real use |
| Going live needs name, contact email, terms URL, icon, category and purpose; business verification is not required to go live | Confirmed | [Basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings) | Host small privacy, terms and data-deletion pages |
| Apps used only by people with a role need no App Review; Standard Access suffices for accounts you own or manage | Confirmed by these pages | [Publish](https://developers.facebook.com/documentation/development/release), [Instagram overview](https://developers.facebook.com/documentation/instagram-platform/overview) | No App Review expected |
| But for apps that have modes, Live mode allows only *approved* permissions, "even users who have a role" | **Conflict** with the row above | [Submission guide](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide) | Biggest project risk; test before Phase 3 |
| One page says an app must be connected to a *verified* business before it can be published; the settings page says verification is not required to go live | **Conflict** | [Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app), [Basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings) | Covered by the test in `META_SETUP.md` |
| "Business apps do not have app modes and rely exclusively on access levels" | Confirmed | [Publish](https://developers.facebook.com/documentation/development/release) | Prefer a business-type setup if offered |
| Instagram publishing: 100 per 24 hours on one line, 50 on another | **Conflict** | [Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Limit endpoint](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit) | Read `quota_total` from the API; assume 50 |
| Instagram accepts JPEG only, 8 MB per image; carousel up to 20 items; caption 2,200 characters | Confirmed | [Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Validate in the composer |
| Instagram photo shape must be between 4:5 and 1.91:1, width 320 to 1440 | Confirmed | [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Phone photos (3:4) must be cropped; the composer does it in the browser |
| Reels: 3 seconds to 15 minutes, 300 MB | Confirmed | [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Supabase's 50 MB limit applies first |
| Instagram `comments` webhooks need Advanced Access | Confirmed | [Webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) | Polling is right |
| Listing comments returns at most 50 per call, cannot filter by time, and leaves out replies unless asked for | Confirmed | [Comments](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments) | Phase 3 must ask for `replies` and follow pages |
| Instagram replies attach to the top-level comment; hidden comments cannot be answered | Confirmed | [Replies](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-comment/replies) | The worker is given the parent comment's ID |
| API calls per 24 hours: 4,800 × impressions (Instagram), 4,800 × engaged users (Page token) | Confirmed | [Rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) | A brand-new, quiet account may have almost no quota; back off using usage headers |
| Standard Access is limited by who logs in: people "who have a role on the requesting app" | Confirmed 25 December 2026 | [Access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels) | One owner can use one app for several of their own Pages |
| `me/accounts` returns "a list of Pages you have a role on" | Confirmed 25 December 2026 | [Page tokens](https://developers.facebook.com/docs/pages/access-tokens) | One login should cover every business |
| Whether that includes Pages in a different portfolio from the app's | Unconfirmed; not stated | Same pages | Tested in `META_SETUP.md`, step 6 |
| Accessing "business data owned by other businesses" makes you a tech provider, with business verification and App Review | Confirmed 25 December 2026 | [Tech providers](https://developers.facebook.com/docs/development/release/tech-providers) | No client accounts |
| New integrations are steered to "Unified Login", which needs a business portfolio | Confirmed | [Instagram overview](https://developers.facebook.com/documentation/instagram-platform/overview) | Facebook Login also works if Instagram is linked to a Page |

Permissions used (listed with reasons in `META_SETUP.md`): `pages_show_list`, `pages_read_engagement`,
`pages_manage_posts`, `pages_manage_engagement`, `pages_read_user_content`, `instagram_basic`,
`instagram_content_publish`, `instagram_manage_comments`. Page video may also need `publish_video`.

## Other platforms

Checked 25 December 2026. None of these is built. PostPilot supports Facebook Pages and Instagram
professional accounts only.

| Platform | Fact | Source | Effect |
|---|---|---|---|
| Facebook personal profile | Creating a post on a person's feed: "You can't perform this operation on this endpoint" | [User feed](https://developers.facebook.com/docs/graph-api/reference/user/feed) | Not possible. Use a Page in your own name, or share by hand |
| Instagram, your own account | Needs a professional account, "a business or creator"; Standard Access is enough for an account you manage | [Overview](https://developers.facebook.com/docs/instagram-platform/overview) | Works like a business account, linked to a Page |
| Threads profile | An app tester can allow posting and replies "at any time", without App Review; 250 posts a day; access lasts 60 days and can be renewed | [Get started](https://developers.facebook.com/docs/threads/get-started), [overview](https://developers.facebook.com/docs/threads/overview) | Possible. From 22 March 2027 only for public profiles of adults |
| YouTube | Since 2 November 2026, uploads from unverified projects "are no longer restricted to private viewing mode" | [Revision history](https://developers.google.com/youtube/v3/revision_history), [Audits](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits) | Possible without a review |
| YouTube | 100 uploads a day; 10,000 other units a day, with 1 for reading comments and 50 for each reply | [Quota](https://developers.google.com/youtube/v3/determine_quota_cost) | Far above our use |
| YouTube | "Personal mode apps do not require OAuth app verification", and only the Google account that made the app can sign in | [Google Cloud help](https://support.google.com/cloud/answer/15549945) | Fits one owner. Not stated: whether it works for every account type |
| YouTube | Community posts are open to launch partners only until 2027 | [Revision history](https://developers.google.com/youtube/v3/revision_history) | Videos only |
| YouTube | Cost or a card is not mentioned on the pages read | Same pages | Confirm before building |
| LinkedIn profile | "Share on LinkedIn" gives `w_member_social` to every developer "without special approval" | [Access](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access) | Possible for your own profile |
| LinkedIn profile | `r_member_social` is closed: "We're not accepting access requests" | [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) | Comments cannot be read |
| LinkedIn | Access lasts 60 days; automatic renewal is described for approved partners only | [Refresh tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens) | Reconnect by hand every 60 days |
| LinkedIn Page | Needs a vetted app: "registered legal organizations for commercial use cases only", with a business email, website and privacy policy | [App review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review) | An application with no certain result. Commercial use also rules out Vercel Hobby |
| TikTok | Not acceptable: "A utility tool to help upload contents to the account(s) you or your team manages" | [Sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines) | Rules out this tool |
| TikTok | "Apps must not be for private or personal use"; until an audit, posts are private | [App review](https://developers.tiktok.com/doc/app-review-guidelines), [Get started](https://developers.tiktok.com/doc/content-posting-api-get-started) | Post by hand in the TikTok app |

## Ads

Checked 25 December 2026. Not part of PostPilot: see [ADS_SETUP.md](ADS_SETUP.md).

| Fact | Source | Effect |
|---|---|---|
| Meta's ads connector works in Claude "without creating a Meta app" | [Help](https://www.facebook.com/business/help/1456422242197840) | Use it instead of building ads into PostPilot |
| New work is saved as a draft for review, and Meta enforces blocks and budget ceilings per ad account | Same page | Approval and limits do not depend on Claude |
| The free tier for ads in your own app is "For development only. Not for production apps running for live advertisers"; the next tier needs App Review | [Authorization](https://developers.facebook.com/documentation/ads-commerce/marketing-api/get-started/authorization) | A second reason not to build it |

## Claude

| Fact | Status | Source | Effect |
|---|---|---|---|
| Custom connectors support OAuth (automatic registration, client metadata document, or your own client ID), a fixed key in a request header, or no sign-in | Confirmed | [Authentication](https://claude.com/docs/connectors/building/authentication) | Use OAuth with a pre-registered client and keep open registration off |
| Redirect address is `https://claude.ai/api/mcp/auth_callback`; a client ID with no secret works, using PKCE | Confirmed | [Authentication](https://claude.com/docs/connectors/building/authentication) | No secret to store or paste anywhere |
| Claude needs a 401 answer that names the sign-in details, and waits 10 seconds for sign-in answers | Confirmed | Same page | Built and tested |
| Limits on tool result size or tool time | Unconfirmed; no official statement found | [Testing](https://claude.com/docs/connectors/building/testing) | Results are kept small: at most 40 posts, 50 results or 50 comments per call |
| Current MCP specification is 2026-07-28; official TypeScript SDK is 2.6.0 | Confirmed | [Transports](https://modelcontextprotocol.io/specification/latest/basic/transports), [SDK](https://github.com/modelcontextprotocol/typescript-sdk) | The server answers both this version and the 2025 one |
| Available on every plan; Free is limited to one custom connector | Confirmed | [Custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | No extra cost |
| Duet needs Pro, Max, Ultra or Team; Bangladesh is on the supported list | Confirmed | [Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) | Depends on the plan's billing country |
| Duet uses "the apps you've connected in Claude"; Anthropic does not say whether that includes custom connectors | Unconfirmed | Same page | Test with step 6 of `DUET_SETUP.md` |
| Custom connectors work in Duet **chats** | Third party, 12 December 2026 | [Corsair](https://corsair.dev/blog/claude-duet-connectors) | Encouraging |
| Duet **scheduled runs** "can't reach my custom connectors" | Third party, 21 October 2026, during preview | [Every](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent) | Do not depend on Duet for the four tasks |
| Claude's own cloud scheduled tasks can use the connectors on your account | Confirmed | [Scheduled tasks](https://claude.com/docs/cowork/scheduled-tasks) | Default for the four tasks; needs a paid plan |
| Which time zone a scheduled task uses | Unconfirmed; not stated | Same page | Name Dhaka time in the request and check the first run |
| A tool set to "Always ask" can stall a scheduled task | Confirmed | Same page | Allow the eight tools the tasks need; the server enforces approval |
| Duet has its own cloud browser and can use saved logins | Confirmed | [Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) | Never save or enter the dashboard login there, or Duet could reach Approvals |

## Expected monthly use (estimate)

Assumes 1 brand, 1 Page and 1 Instagram account, 6 posts a week including 2 videos of 50 MB each,
and media kept about 3 weeks (2 weeks planned ahead plus 7 days). These are calculations, not measurements.

| Limit | Free | Expected | Used | 50% spare? |
|---|---|---|---|---|
| Function calls | 500,000 | about 10,000 (4,464 comment syncs, plus publishing, replies and MCP) | 2% | Yes |
| File storage | 1 GB | about 330 MB at peak | 33% | Yes, for one brand |
| Egress | 5 GB | about 2 GB (each file fetched about 4 times, once of them for the backup) | 40% | Yes |
| Database | 500 MB | 44 MB when new, then under 3 MB a month (1,000 comments took 0.7 MB; both measured on the local stack) | 16% after a year | Yes |
| Instagram publishing | 50 per day (lower figure) | 1 per day | 2% | Yes |
| Instagram API calls | 4,800 × impressions per day | about 1,600 per day (10 posts every 10 minutes) | 33% at 1 impression | Yes, unless the account has none |

Backups fetch each photo and video once, not every week.

Storage passes 50% with a second brand posting at the same rate, or about three 50 MB videos a week.
The free limits are shared by all brands, and by any other project in the same Supabase organization. To keep 50% spare, new photos and videos should stay under about 130 MB a week in
total: egress is the first limit reached (4 fetches per file, 4.3 weeks a month, 2.5 GB, less about 0.3 GB for the rest).
Ways to stay under: compress videos, upload closer to the publish date, or delete media sooner than 7 days.
