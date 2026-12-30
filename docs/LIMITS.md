# Limits and platform facts

Checked **24 December 2026** against official pages unless a row says otherwise.
The Meta login, publishing and comment rows and all LinkedIn rows were checked for Phase 3 on 25 December 2026. The Claude rows were checked again for Phase 5, and the hosting and
Supabase rows for Phase 6, on 24 December.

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
| An upload link is "valid for 2 hours", which cannot be changed, and one link cannot be taken back | Confirmed 25 December 2026; one file each, tested on the local stack | [Upload FAQ](https://supabase.com/docs/guides/storage/uploads/faq) | Claude sends a file without holding a key. A file that comes after its place was closed is deleted by the worker |
| Files in a private bucket open only with a signed link, for as long as it is made for | Confirmed 25 December 2026, and tested on the local stack | [Serving files](https://supabase.com/docs/guides/storage/serving/downloads) | 1 hour for people, 6 hours for a platform. Facebook and Instagram fetch the file through such a link; not yet tried with a real account |
| Functions can look up the address behind a name (`Deno.resolveDns`) | Works in the local function runtime; Supabase's pages do not mention it | None | If it fails, Cloudflare's free public service is asked instead: only the name of the website is sent |
| Converting a 12-megapixel photo takes about 0.7 s of CPU time and one of 16.8 megapixels about 0.8 s | Measured here on 25 December 2026, not on Supabase | `supabase/functions/mcp/media.ts` | Larger photos are refused. The browser converts them when added in the dashboard |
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
| But for apps that have modes, Live mode allows only *approved* permissions, "even users who have a role" | **Conflict** with the row above | [Submission guide](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide) | Biggest open question; step 9 of `META_SETUP.md` answers it |
| One page says an app must be connected to a *verified* business before it can be published; the settings page says verification is not required to go live | **Conflict** | [Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app), [Basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings) | Covered by the test in `META_SETUP.md` |
| "Business apps do not have app modes and rely exclusively on access levels" | Confirmed | [Publish](https://developers.facebook.com/documentation/development/release) | Prefer a business-type setup if offered |
| Instagram publishing: 100 per 24 hours on one line, 50 on another | **Conflict** | [Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Limit endpoint](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit) | Read `quota_total` from the API; assume 50 |
| Instagram accepts JPEG only, 8 MB per image; carousel up to 20 items on one line, 10 on another, all cut to the shape of the first; caption 2,200 characters, 30 hashtags | Confirmed | [Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Checked before approval; 10 items at most |
| Instagram photo shape must be between 4:5 and 1.91:1, width 320 to 1440 | Confirmed | [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Phone photos (3:4) must be cropped; the composer does it in the browser |
| Reels: MP4 or MOV, H.264 or HEVC, 3 seconds to 15 minutes, 300 MB, at most 1,920 pixels wide, the index ("moov") at the front; 9:16 is only recommended | Confirmed 25 December 2026 | [Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Supabase's 50 MB limit applies first. The index is moved to the front when a file comes in. The page also says "no edit lists", which phones often write: not checked, so Instagram may refuse such a video and the reason is shown |
| Instagram `comments` webhooks need Advanced Access | Confirmed | [Webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) | Polling is right |
| Listing comments returns at most 50 per call, cannot filter by time, and leaves out replies unless asked for | Confirmed | [Comments](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments) | `replies` are asked for in the same call. Only the newest 15 posts and 50 comments on each are read |
| Instagram replies attach to the top-level comment; hidden comments cannot be answered | Confirmed | [Replies](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-comment/replies) | The worker is given the parent comment's ID |
| API calls per 24 hours: 4,800 × impressions (Instagram), 4,800 × engaged users (Page token) | Confirmed | [Rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) | A brand-new, quiet account may have almost no quota; back off using usage headers |
| Standard Access is limited by who logs in: people "who have a role on the requesting app" | Confirmed 25 December 2026 | [Access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels) | One owner can use one app for several of their own Pages |
| `me/accounts` returns "a list of Pages you have a role on" | Confirmed 25 December 2026 | [Page tokens](https://developers.facebook.com/docs/pages/access-tokens) | One login should cover every business |
| Whether that includes Pages in a different portfolio from the app's | Unconfirmed; not stated | Same pages | Tested in `META_SETUP.md`, step 9 |
| Accessing "business data owned by other businesses" makes you a tech provider, with business verification and App Review | Confirmed 25 December 2026 | [Tech providers](https://developers.facebook.com/docs/development/release/tech-providers) | No client accounts |
| New integrations are steered to "Unified Login", which needs a business portfolio | Confirmed | [Instagram overview](https://developers.facebook.com/documentation/instagram-platform/overview) | Facebook Login also works if Instagram is linked to a Page |

Permissions used (listed with reasons in `META_SETUP.md`): `pages_show_list`, `pages_read_engagement`,
`pages_manage_posts`, `pages_manage_engagement`, `pages_read_user_content`, `instagram_basic`,
`instagram_content_publish`, `instagram_manage_comments`, and `business_management`, which Meta adds itself.

### Signing in and publishing

Checked 25 December 2026. Nothing here has been tried with a real account yet.

| Fact | Source | Effect |
|---|---|---|
| Login for Business can use a saved configuration (`config_id`) or a list of permissions (`scope`) | [Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business) | The list is used, unless `META_CONFIG_ID` is set |
| The redirect address must match an entry on the app's list exactly and use HTTPS | [Login security](https://developers.facebook.com/docs/facebook-login/security) | One address: `/connect` |
| A user token lasts about 60 days after exchange. Page tokens made from it have no expiry date, but stop working when the person changes their password or removes the app | [Long-lived tokens](https://developers.facebook.com/documentation/facebook-login/guides/access-tokens/get-long-lived) | Only Page tokens are kept. The dashboard asks to connect again when one stops working |
| Calls can carry `appsecret_proof`, which makes a stolen token useless without the App Secret | [Login security](https://developers.facebook.com/docs/facebook-login/security) | Sent with every call |
| If the role on a Page comes through Business Manager, Instagram publishing and comments also need `ads_management` or `ads_read` | [Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) | Explained in `META_SETUP.md` |
| Page photos: 10 MB. Photos uploaded with `published=false` can be attached to one post, and are kept about 24 hours | [Photos](https://developers.facebook.com/docs/graph-api/reference/page/photos), [Posts](https://developers.facebook.com/documentation/pages-api/posts) | Every photo post is made this way, so publishing is one single step |
| The longest text on a Page: 63,206 characters is the usual figure | **Not stated** on [Page feed](https://developers.facebook.com/docs/graph-api/reference/page/feed) | Used as the limit |
| The Reels interface for Pages accepts 3 to 90 seconds, 9:16, 30 a day | [Videos](https://developers.facebook.com/docs/graph-api/reference/page/videos) | The ordinary video interface is used, which has no such limits |
| Instagram containers expire after 24 hours; 400 may be made in 24 hours | [Media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) | Made again after 20 hours |
| Error 190 means the token no longer works; 4, 17, 32, 341, 368 and 613 mean slow down; 1 and 2 have no clear meaning | [Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling) | After 1 or 2 the post is looked for, not sent again |
| Instagram's comment pages name a "Facebook User token"; publishing also accepts a Page token | [Comments](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments) | **Unconfirmed**: a Page token is used for both. Step 9 of `META_SETUP.md` tests it |

## LinkedIn

Checked 25 December 2026. For the owner's own profile only. Nothing here has been tried with a real account yet.

| Fact | Status | Source | Effect |
|---|---|---|---|
| It is forbidden to "Use the Content or the APIs to automate posting on the LinkedIn Services" | Confirmed | [API terms, 3.1 (26)](https://www.linkedin.com/legal/l/api-terms-of-use) | The timer never posts there. The owner presses **Post now** for each post |
| Tools that use the official APIs are allowed "as long as the usage adheres to LinkedIn's terms and policies" | Confirmed | [Help](https://www.linkedin.com/help/linkedin/answer/a1341387) | Same |
| "Share on LinkedIn" gives `w_member_social` and "Sign In with LinkedIn using OpenID Connect" gives `openid profile`, both without a review | Confirmed | [Share](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin), [Sign in](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) | Free, and enough for this |
| Access lasts 60 days and cannot be renewed automatically | Confirmed | [Sign-in flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow) | The dashboard warns 7 days before on Today, and 14 days before in Settings |
| 150 requests per member per day | Confirmed | [Share](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin) | A post uses 1 to about 45 |
| Reading posts and comments needs `r_member_social`, which is closed | Confirmed | [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) | No comments. A lost answer is settled by the owner, not by the worker |
| Versions are dated and work for at least a year; 202611 is used | Confirmed | [Versioning](https://learn.microsoft.com/en-us/linkedin/marketing/versioning) | Update once a year: see the runbook |
| Reserved characters in the text must be escaped, and a hashtag has its own form | Confirmed; Bangla hashtags are not mentioned | [Little text](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format) | Done by the adapter. Check a Bangla hashtag in the first real post |
| Whether the self-serve product may use the newer Posts interface | **Unconfirmed**; the Share page still describes the older one | [Posts](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api) | The first real post answers it |
| The profile's ID is the `sub` value from sign-in | **Unconfirmed**; follows from the pages, but is not stated | [Sign in](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) | Same |
| "Posts can contain up to 3,000 characters" | Confirmed 25 December 2026 for the website; the developer pages give no number | [Help](https://www.linkedin.com/help/linkedin/answer/a528176) | Used as the limit |
| Several photos: 2 to 20, no video among them, under 36,152,320 pixels each. A video: MP4 only, 3 seconds to 30 minutes, 75 KB to 500 MB | Confirmed 25 December 2026 | [Several photos](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/multiimage-post-api), [videos](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api) | A MOV video is refused for LinkedIn before approval |

## YouTube

Checked 30 December 2026. For the owner's own channels only. Nothing here has been tried with a real channel yet. The steps
are in [YOUTUBE_SETUP.md](YOUTUBE_SETUP.md).

| Fact | Status | Source | Effect |
|---|---|---|---|
| Uploads from unverified projects "are no longer restricted to private viewing mode", since 2 November 2026 | Confirmed | [Revision history](https://developers.google.com/youtube/v3/revision_history) | No review by Google is needed |
| 100 uploads a day, and 10,000 units a day for the rest | Confirmed | [Getting started](https://developers.google.com/youtube/v3/getting-started) | A post uses 1 upload and about 55 units, if a change to a video still costs 50 |
| No price, card or billing account is named on any page read | **Not stated either way** | [Getting started](https://developers.google.com/youtube/v3/getting-started), [projects](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects) | The guide says to stop if a screen asks for a card |
| A **Personal** app needs no verification, shows no warning, has no 7-day end, and works only for the Google account that made it. It cannot be changed later | Confirmed | [Audience](https://support.google.com/cloud/answer/15549945) | Recommended in the guide |
| An app in **Testing** loses its access after 7 days | Confirmed | [Audience](https://support.google.com/cloud/answer/15549945) | The dashboard shows the end date when Google gives one |
| Whether a **Personal** app can use several channels of one Google account, and that Google asks which channel | **Unconfirmed**; no page read says so | | The first real sign-in answers it |
| Lasting access ends after 6 months without use | Confirmed | [OAuth](https://developers.google.com/identity/protocols/oauth2) | Then the account asks to be connected again |
| "you must not automate or trigger views, uploads, comments, likes, dislikes, or other actions without the user's prior specific and express consent" | Confirmed | [Developer policies, III.I.2](https://developers.google.com/youtube/terms/developer-policies) | The owner's approval of each post is that consent. Without it nothing is sent, not even as private |
| "Promoting your own business … by uploading original audiovisual content" is a permitted use | Confirmed | Same page, III.G.2 | Fits this tool |
| The app must link to YouTube's terms, say in its own terms that they apply, and name YouTube API Services and Google's privacy policy in its privacy policy | Confirmed | Same page, III.A | Done in Settings and on the policy pages |
| Stored channel data must be refreshed or deleted after 30 days | Confirmed | Same page, III.E.4 | Kept: the channel's name and ID, and the IDs of our own videos. The name is refreshed when the channel is connected again. Comments are not collected |
| Title 100 characters, description 5,000, neither with `<` or `>` | Confirmed | [Videos](https://developers.google.com/youtube/v3/docs/videos) | Checked before approval. The first line of the text is the title |
| Changing `status` switches off `embeddable` and `publicStatsViewable` when they are left out, but keeps the answers about children and AI | Confirmed | [Update](https://developers.google.com/youtube/v3/docs/videos/update) | The adapter names the first two, and never answers the others for the owner |
| Making a video public needs `youtube.force-ssl` or wider; `youtube.upload` is not enough | Confirmed | Same page | That scope is asked for, because videos go up as private first |
| Square or upright videos of up to 3 minutes become Shorts | Confirmed | [YouTube Help](https://support.google.com/youtube/answer/15424877) | Said in the editor |
| Google shows the client secret once, and deletes clients unused for 6 months | Confirmed | [Clients](https://support.google.com/cloud/answer/15549257) | In the guide |

## X

Checked 30 December 2026. **Not built, because it is not free.**

| Fact | Source | Effect |
|---|---|---|
| "The X API uses pay-per-usage pricing", and credits are bought "upfront". No free plan is named | [Pricing](https://docs.x.com/x-api/getting-started/pricing) | Against the rule of no new cost |
| $0.015 for each post, $0.200 for each post with a link. No price for uploading photos is stated | Same page | 30 posts a month: $0.45 without links, $6.00 with links |
| One-time free credits need a first purchase with a card, and end after 3 months | [Free credits](https://docs.x.com/x-api/getting-started/free-credits.md) | Not a free plan |
| "Never post identical or substantially similar content across" several accounts | [Developer policy](https://docs.x.com/developer-terms/policy) | Two brands could not share a text there |
| A link can open X with the text already filled in, and the person presses Post | [Web intent](https://docs.x.com/x-for-websites/post-button/guides/web-intent) | A free way by hand, for text and links but not photos |

## Other platforms

Checked 25 December 2026. Of these, only the LinkedIn profile and YouTube are built.

| Platform | Fact | Source | Effect |
|---|---|---|---|
| Facebook personal profile | Creating a post on a person's feed: "You can't perform this operation on this endpoint" | [User feed](https://developers.facebook.com/docs/graph-api/reference/user/feed) | Not possible. Use a Page in your own name, or share by hand |
| Instagram, your own account | Needs a professional account, "a business or creator"; Standard Access is enough for an account you manage | [Overview](https://developers.facebook.com/docs/instagram-platform/overview) | Works like a business account, linked to a Page |
| Threads profile | An app tester can allow posting and replies "at any time", without App Review; 250 posts a day; access lasts 60 days and can be renewed | [Get started](https://developers.facebook.com/docs/threads/get-started), [overview](https://developers.facebook.com/docs/threads/overview) | Possible. From 22 March 2027 only for public profiles of adults |
| YouTube | Videos on the owner's own channels | [YouTube](#youtube) | Built |
| YouTube | Comments cost 1 unit to read and 50 for each reply, of 10,000 a day. Stored comments must be refreshed or deleted after 30 days | [Quota](https://developers.google.com/youtube/v3/determine_quota_cost), [policies](https://developers.google.com/youtube/terms/developer-policies) | Possible, not built |
| YouTube | Community posts are open to launch partners only until 2027 | [Revision history](https://developers.google.com/youtube/v3/revision_history) | Videos only |
| LinkedIn profile | "Share on LinkedIn" gives `w_member_social` to every developer "without special approval" | [Access](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access) | Built: see [LinkedIn](#linkedin) |
| LinkedIn profile | `r_member_social` is closed: "We're not accepting access requests" | [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) | Comments cannot be read |
| LinkedIn | Access lasts 60 days; automatic renewal is described for approved partners only | [Refresh tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens) | Reconnect by hand every 60 days |
| LinkedIn Page | Checked again 30 December 2026. Needs the Community Management product, "only available to registered legal organizations for commercial use cases only": legal name, registered address, website, privacy policy and a business email. A super admin of the Page must verify the app | [App review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review) | Not built. An application with no certain result. Commercial use also rules out Vercel Hobby |
| LinkedIn Page | It must be requested with a new app "that don't have access to other API products" | [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) | The app for the profile cannot be used |
| LinkedIn Page | The first level allows 500 calls a day for 12 months. The full level needs a video of the working tool | [Access](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access) | The first level is enough to start |
| LinkedIn Page | Use for your own Pages is foreseen (section 1.8). No fee is named. The pages do not say whether a timer may post, or whether one sign-in covers every Page of an administrator | [Terms](https://www.linkedin.com/legal/l/marketing-api-terms), [roles](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role) | **Unconfirmed**: ask LinkedIn before a timer posts there |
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
| Duet uses "the apps you've connected in Claude"; Anthropic does not say whether that includes custom connectors | Unconfirmed | Same page | Test with step 8 of `DUET_SETUP.md` |
| Custom connectors work in Duet **chats** | Third party, 12 December 2026 | [Corsair](https://corsair.dev/blog/claude-duet-connectors) | Encouraging |
| Duet **scheduled runs** "can't reach my custom connectors" | Third party, 21 October 2026, during preview | [Every](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent) | Do not depend on Duet for the four tasks |
| Claude's own cloud scheduled tasks can use the connectors on your account | Confirmed | [Scheduled tasks](https://claude.com/docs/cowork/scheduled-tasks) | Default for the four tasks; needs a paid plan |
| Which time zone a scheduled task uses | Unconfirmed; not stated | Same page | Name Dhaka time in the request and check the first run |
| A tool set to "Always ask" can stall a scheduled task | Confirmed | Same page | Allow the tools the tasks need; the server enforces approval |
| Sending a file from the chat to a connector does not work with custom connectors | Confirmed 25 December 2026 | [Send files](https://support.claude.com/en/articles/18534325-send-files-to-connected-apps-and-save-files-from-them), [for developers](https://claude.com/docs/connectors/building/files) | Claude gives a public address, or sends the file from its own computer through an upload link |
| A connector can show the user a form ("elicitation"). It needs protocol 2026-07-28, works in chats on the web, desktop and phone, and allows about 90 seconds and 4,000 characters | Confirmed 25 December 2026 | [Elicitation](https://claude.com/docs/connectors/building/elicitation) | Used by `approve_post`. A post that does not fit is refused, not cut |
| "In scheduled or unattended runs, nobody is there to answer" such a form | Confirmed 25 December 2026 | Same page | A scheduled task cannot approve |
| "It doesn't promise that a person sees the request" | Confirmed 25 December 2026 | Same page | Approving from Claude is off until the owner turns it on, and `approve_post` stays on "Always ask" |
| Whether Duet shows these forms, or can send files to an upload link | Unconfirmed; the pages do not mention Duet | Same page | Test with step 8 of `DUET_SETUP.md` |
| Duet has its own cloud browser and can use saved logins | Confirmed | [Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) | Never save or enter the dashboard login there, or Duet could reach Approvals |

## Expected monthly use (estimate)

Assumes 1 brand, 1 Page and 1 Instagram account, checked every 10 minutes, 6 posts a week including 2 videos of 50 MB each,
and media kept about 2 weeks (planned 2 weeks ahead, deleted a day after publishing). These are calculations, not measurements.

| Limit | Free | Expected | Used | 50% spare? |
|---|---|---|---|---|
| Function calls | 500,000 | about 10,000 (4,464 comment syncs, plus publishing, replies and MCP) | 2% | Yes |
| File storage | 1 GB | about 240 MB at peak | 24% | Yes, also for two brands |
| Egress | 5 GB | about 2 GB (each file fetched about 4 times, once of them for the backup) | 40% | Yes |
| Database | 500 MB | 44 MB when new, then under 3 MB a month (1,000 comments took 0.7 MB; both measured on the local stack) | 16% after a year | Yes |
| Instagram publishing | 50 per day (lower figure) | 1 per day | 2% | Yes |
| Instagram API calls | 4,800 × impressions per day | about 1,600 per day (10 posts every 10 minutes) | 33% at 1 impression | Yes, unless the account has none |

Backups fetch each photo and video once, not every week.

Storage passes 50% with about four 50 MB videos a week. A post that waits for months keeps its files for months.
The free limits are shared by all brands, and by any other project in the same Supabase organization. To keep 50% spare, new photos and videos should stay under about 130 MB a week in
total: egress is the first limit reached (4 fetches per file, 4.3 weeks a month, 2.5 GB, less about 0.3 GB for the rest).
A file that Claude sends through an upload link is fetched once more, so with only such files it is about 100 MB a week.
Ways to stay under: compress videos, or give Claude a public address.
