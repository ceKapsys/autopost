# Runbook

Never paste a password, secret key, token or backup file into a chat with Claude.

"SQL Editor" means the one in your [Supabase project](https://supabase.com/dashboard).

## Every week

1. On your computer, in this repository:

   ```bash
   npm run backup
   ```

   It asks for your dashboard login and saves to `PostPilot-backups` in your home folder. Copy that folder to a second
   place you trust, such as an encrypted drive. It holds people's names and comments, so never put it in this public
   repository.
2. Open **Today** in the dashboard. It tells you about failures, accounts to reconnect, a late backup, and any free
   limit that is 70% used.

Once a month, look at data transfer on [Supabase's usage page](https://supabase.com/dashboard/org/_/usage). It is the one
limit the dashboard cannot see.

## Stop everything now

Press **Pause everything** on any screen. If the dashboard does not open, run this in the SQL Editor:

```sql
update public.app_settings set paused = true;
```

A post that is being sent at that moment may still go out. Nothing new starts.

**Before you press Resume**, look at **Calendar** for approved posts whose time has passed. They go out as soon as you
resume. Move or reject the ones you no longer want.

## Something went wrong with a post or reply

| You see | Do this |
|---|---|
| **Check needed** | The answer from the platform was lost. Look at the account, then answer the question on **Today**. Nothing is sent again unless you decide so |
| **Failed** | Read the reason, then choose **Fix and reschedule** |
| LinkedIn post still **Approved** after its time | Press **Post now** on **Today**. LinkedIn does not allow automatic posting |
| **An account needs connecting again** | **Settings > Connect again** next to the account. Overdue posts then wait for your approval, so nothing old goes out by surprise |
| **Late** | Something is paused, or an account needs reconnecting. If neither, look at **Edge Functions > publish-worker > Logs** in Supabase |
| No new comments | **Edge Functions > comments-sync > Logs** |
| **Actions > Deploy** failed on GitHub | Open the failed step. If it names a secret or variable, or says the token is not valid, repeat step 3 of [Move to Cloudflare](#move-to-cloudflare), or step 7 of [SETUP.md](SETUP.md) on Vercel. The previous version stays online |
| Many things at once | Run `npm run check -- https://YOUR-SITE.vercel.app`. It names what is broken |

## Someone may have your login

1. Lock everyone out, including yourself. This works at once, even for a session that is already open:

   ```sql
   delete from private.allowed_emails;
   ```

   Posts and replies you already approved still go out. Run the pause command above too if you want to stop them.
2. End every session, Claude's included:

   ```sql
   delete from auth.sessions;
   ```

3. In **Authentication > Users**, set a new password.
4. Let yourself back in, with your own address in lower case:

   ```sql
   insert into private.allowed_emails values ('you@example.com');
   ```

5. Check **Approvals**, **Calendar** and the FAQ rules before you resume. The `audit_log` table in **Table Editor** shows
   every change and who made it.
6. Connect Claude again from [DUET_SETUP.md](DUET_SETUP.md), step 3.

If only Claude is the worry, use **Settings > Claude > Disconnect Claude**. It works at once.

If the timer's own secret may have leaked, replace it. Nothing else needs changing:

```sql
select vault.update_secret((select id from vault.secrets where name = 'worker_secret'),
  replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
```

## Someone asks you to delete their data

Your public [data deletion page](../data-deletion.html) promises this within 30 days.

1. Find one of their comments in **Comments**. Look under **Done** too.
2. Press **⋯** next to the comment, then **Delete this person's data**, then keep **Hold to delete** pressed until it
   fills. This removes all their comments on that platform, your replies as stored here, and their traces in the change
   log. They are not collected again.
3. If they also wrote on the other platform, do the same there.
4. Make a new backup with `npm run backup`. Then delete older backup files, in both places you keep them: they still hold
   the old data. If you ever restore an older backup, delete the person's data again.
5. If Claude wrote about them in a chat or a report, delete that chat.
6. Tell them it is done, and that their comment on Facebook or Instagram stays until they delete it there.

If they ask what you hold about them, the same screen shows it.

## Once a year

Facebook and LinkedIn retire old versions of their interfaces. Ask Claude Code to update `GRAPH_VERSION` in
`supabase/functions/_shared/meta.ts` and `LINKEDIN_VERSION` in `supabase/functions/_shared/linkedin.ts`, then
[install the new version](#install-a-new-version). LinkedIn's current one, 202611, works at least until November 2027.

## Restore a backup

A backup goes into a **new, empty** Supabase project, so restoring can never overwrite anything. The Free plan allows two
projects. Do this too if you only want to practise, then delete the practice project.

1. Pause the old project's posts, if it still works, so that both do not run at once.
2. Do steps 1 to 6 of [SETUP.md](SETUP.md) with the new project. In step 5, put the **new** address and key into
   `.env.local`. Do not add a brand.
3. Send the backup. Use the newest file, and keep the `media` folder next to it:

   ```bash
   npm run restore -- "PATH/TO/PostPilot-backups/2026-12-25T04-13-00.json"
   ```

4. In the **new** project's SQL Editor:

   ```sql
   select private.restore_backup();
   ```

   It answers with how many brands, posts and comments came back.
5. Everything is paused, nothing is approved, and automatic replies are off. That is on purpose: a post may have gone
   out after the backup was made. Restored posts carry a note and must be approved one by one. **Look at the account
   first**, then approve or reject each one.
6. Reconnect your real accounts. Tokens are never in a backup.
7. If you are moving for good: replace both values in GitHub (Cloudflare) or Vercel, deploy, set the Site URL and connect Claude (steps 7 to 9
   of SETUP.md). To replace a value, add `--force` to the `npx vercel env add` command.
8. Turn automatic replies back on in Settings, then press **Resume**.

## Install a new version

Make a backup first. Then, one at a time:

```bash
git pull
```

```bash
npm install
```

```bash
npx supabase db push --remote
```

```bash
npx supabase functions deploy --no-verify-jwt
```

The dashboard deploys by itself when `main` changes: see **Actions > Deploy** on GitHub. If you did not set that up, run:

```bash
npx vercel --prod
```

Then check it:

```bash
npm run check -- https://YOUR-SITE.vercel.app
```

If the new dashboard misbehaves, go back to the previous one. This does not undo database changes. On Cloudflare, see the
end of [Move to Cloudflare](#move-to-cloudflare). On Vercel:

```bash
npx vercel rollback
```

## Supabase paused the project

Free projects with little activity for 7 days are paused, after a warning email. Checking comments every 10 minutes should
prevent this once an account is connected, but Supabase does not promise it.

Open the project in Supabase and choose **Resume project**. This is possible for a year. Posts you approved for the time
in between go out as soon as it is back, so be ready to press **Pause everything**.

## Running out of space

| Limit | What to do |
|---|---|
| Photos and videos | Use shorter or smaller videos, and add them closer to their date. A file stays until its post is out, and is removed a day later |
| Database | Tell me. It should take years to fill at the expected use, so something is probably wrong |
| Function calls | Look at **Edge Functions** in Supabase to see which one is called so often |
| Data transfer | Use fewer or smaller videos until the next billing month |

Do not add a card or upgrade to get past a limit unless you decide to pay. Nothing here needs it.

## Move to Cloudflare

Do this before using the dashboard for a business. Cloudflare's free plan has no rule against it. Vercel keeps working
until step 3, and your posts, login and Claude connection stay in Supabase.

> **Do not delete anything in Vercel, and do not remove its Supabase integration, before step 5 is done.** Removing the
> integration deletes every database that is still inside it.

**1. Back up.** Run `npm run backup`.

**2. Prepare Cloudflare.** Use a free account at <https://dash.cloudflare.com/sign-up>. If it insists on a card, stop.

1. Open **Workers & Pages**. Next to **Your subdomain**, check the name or choose a short one. The first address will be
   `https://postpilot.YOUR-NAME.workers.dev`. Do not choose **Create Worker**: GitHub creates it in step 3.
2. On the same page, under **Account Details**, copy the **Account ID**.
3. Open **Manage account > Account API tokens > Create Token**. Choose the ready-made **Edit Cloudflare Workers**, limit
   it to this account and, if it asks for a zone, to one domain. Cloudflare shows the token once.

**3. Tell GitHub.** In the repository, open **Settings > Secrets and variables > Actions**.

| Tab | Name | Value |
|---|---|---|
| Secrets | `CLOUDFLARE_API_TOKEN` | The token |
| Variables | `VITE_SUPABASE_URL` | Your project URL, as in `.env.local` |
| Variables | `VITE_SUPABASE_PUBLISHABLE_KEY` | The publishable key (`sb_publishable_...`), never a secret key |
| Variables | `CLOUDFLARE_ACCOUNT_ID` | The account ID. Add this one last: it switches the deploys to Cloudflare |

Then run **Actions > Deploy > Run workflow**. The last step of the **cloudflare** job shows the address.

**4. Switch to the new address.**

If a domain of yours is in the same Cloudflare account, use it, so that the address never changes again: open **Workers &
Pages > postpilot > Settings > Domains & Routes > Add > Custom Domain** and enter a new name such as
`postpilot.YOUR-DOMAIN.com`. Cloudflare makes the DNS record and certificate. Then open the domain's
**SSL/TLS > Edge Certificates** and turn on **Always Use HTTPS**: without it, `http://` opens the site unencrypted. It
applies to every address on that domain. Use the new address below.

1. In Supabase, set **Authentication > URL Configuration > Site URL** to the address, with no slash at the end.
2. Run `npm run check -- https://YOUR-ADDRESS`. Every line should say `ok`.
3. Sign in there on your phone and add it to your home screen.
4. In your Meta app, change the three legal links under **App settings > Basic** and the redirect address. In your
   LinkedIn app and your Google client, change the redirect address.

**5. Take the database out of Vercel.** Only needed if it was made through Vercel's Supabase integration. To
find out, open **Integrations** in Vercel: if Supabase has a `billable` badge, treat it as made by Vercel. The address,
keys, data and functions stay the same, and there is no downtime between two Free organizations.

1. In [Supabase](https://supabase.com/dashboard), create an organization on the **Free** plan with the same login.
2. Open the project's **Settings > General > Transfer project** and choose that organization. Read what it says will
   change. If it names a cost or something it will remove, stop and ask.
3. Check that the project now appears under your own organization. Then run the check from step 4 again, and ask Claude
   to list your brands. If Claude asks you to sign in, connect it again from [DUET_SETUP.md](DUET_SETUP.md), step 3.

**6. Clean up.** Only when step 5 is confirmed: delete the Vercel project, its token, and the three `VERCEL_` secrets in
GitHub.

To go back to an earlier version later: **Workers & Pages > postpilot > Deployments**, the three dots, **Rollback**.
