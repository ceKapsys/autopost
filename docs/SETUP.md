# Setup

Do this once. Never paste a password, secret key or token into a chat with Claude.

## 1. Create the database

1. Sign in at <https://supabase.com/dashboard> and create a project on the **Free** plan. If it asks for a
   card, stop: nothing here should need one.
2. Choose a region near you. Let it generate a database password and save it in your password manager.

## 2. Create the tables

You need Node 22.18 or later. In this repository on your computer:

```bash
npm install
```

```bash
npx supabase login
```

```bash
npx supabase link
```

```bash
npx supabase db push --remote
```

`login` opens your browser. `link` lets you pick the project; if a database password is requested, type it there.
`--remote` is needed: without it, the last command looks for a database on your own computer. It names the project and
lists eleven files before it changes anything.

## 3. Allow your email address

In the Supabase dashboard open **SQL Editor** and run this with your own address, in lower case:

```sql
insert into private.allowed_emails values ('you@example.com');
```

## 4. Close sign-up and create your login

Menu names can change slightly.

1. **Authentication > Sign In / Providers**: turn off **Allow new users to sign up**. Leave the Email provider on.
2. **Authentication > Hooks**: add a **Before User Created** hook, type Postgres, schema `private`,
   function `before_user_created`.
3. **Authentication > Users > Add user**: enter the same address and a long, unique password, and mark the
   email as confirmed.

Do not save this password in Claude or Claude Duet. Duet has its own browser, and with this login it could
reach your Approvals screen.

## 5. Run the dashboard

1. Copy `.env.example` to `.env.local`.
2. In the Supabase project's API settings, copy the project URL and the **publishable** key
   (`sb_publishable_...`) into it. Never use the secret key (`sb_secret_...`) here.
3. Start it:

```bash
npm run dev
```

Open <http://localhost:5173>, sign in, and add a brand in Settings.

## 6. Turn on publishing

Send the server functions to your project:

```bash
npx supabase functions deploy --no-verify-jwt
```

The flag lets the timer and Claude reach them. Each function then checks its caller itself and refuses strangers.
If it asks for Docker, add `--use-api` to the end of the command.

In **SQL Editor**, tell the timer where the workers are. Use your own project URL, with no slash at the end:

```sql
update private.worker_settings set project_url = 'https://YOUR-PROJECT.supabase.co';
```

The timer's own secret is created inside the database, so there is no key to copy.

To try it, add a test account in Settings, write a post, choose **Now**, then **Approve and schedule**. It should
show as Published in the Calendar within two minutes. Test accounts publish nowhere.

To try comments, add an FAQ rule in Settings, open **Comments > Try it with a test comment**, add one, then press
**Check now**.

## 7. Put the dashboard online

This gives you an address you can open on your phone. Your dashboard login protects it. Vercel's free **Hobby** plan
is for personal, non-commercial use. **For a business, use Cloudflare instead**, which is also free: follow
[Move to Cloudflare](RUNBOOK.md#move-to-cloudflare) and skip the rest of this step.

If you connected Supabase through Vercel's integration, the build finds the address and the publishable key by itself,
and ignores the passwords and secret keys the integration also adds. Make sure it is the same Supabase project you
prepared in steps 1 to 6, and that its plan says $0.

Otherwise, add the two values from `.env.local` in the Vercel project under **Environment Variables**, for
**Production**: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Both are safe to publish; never enter a key
that starts with `sb_secret_`.

### Deploy by itself, from GitHub

The workflow in `.github/workflows/deploy.yml` tests every change on `main` and then puts it online. It is free while
this repository is public. It needs three values, entered once:

1. **Project ID** (`prj_...`): in Vercel, open the project, then **Settings > General**.
2. **Team ID**: switch to your team, then **Settings > General**, near the bottom.
3. **Token**: open <https://vercel.com/account/tokens> and create one. Under **Scope**, choose your team and then only
   this project. Choose an expiration date and note it down. Vercel shows the token once.

In GitHub, open the repository's **Settings > Secrets and variables > Actions > New repository secret** and add:

| Name | Value |
|---|---|
| `VERCEL_PROJECT_ID` | The project ID |
| `VERCEL_ORG_ID` | The team ID |
| `VERCEL_TOKEN` | The token |

Then open **Actions > Deploy > Run workflow**, or push a change to `main`. Vercel's own deployments on every commit are
turned off in `vercel.json`, so nothing is deployed twice. When the token expires, the deploy fails: create a new one and
replace the secret.

### Or deploy from your computer

The first time, this asks which project to use. Choose the existing one.

```bash
npx vercel --prod
```

Either way, a changed value only takes effect after you deploy again.

Then, in Supabase, open **Authentication > URL Configuration** and set **Site URL** to your address, such as
`https://YOUR-SITE.vercel.app`, with no slash at the end.

Open the address on your phone, sign in, and add it to your home screen.

## 8. Connect your accounts and Claude

- [Facebook and Instagram](META_SETUP.md)
- [LinkedIn](LINKEDIN_SETUP.md)
- [YouTube](YOUTUBE_SETUP.md)
- [Claude and Claude Duet](DUET_SETUP.md)

You can do these in any order, and later.

## 9. Check everything

This looks at your site and project from outside, as a stranger would. It uses no password and changes nothing.

```bash
npm run check -- https://YOUR-SITE.vercel.app
```

Every line should say `ok`. A line that says `FAILED` names the step to fix. If you have not connected Claude yet, the
last line fails until you do.

## 10. Make the first backup

Supabase makes no backups on the Free plan, so this is your only copy.

```bash
npm run backup
```

It asks for your dashboard login. The [runbook](RUNBOOK.md) covers the weekly routine, restoring, and what to do when
something goes wrong.

## If something is wrong

| You see | Cause |
|---|---|
| "Not connected to a database yet" | `.env.local` is missing or incomplete; restart `npm run dev` after editing it |
| "This address is not on the allow list" | Step 3 was skipped or the address differs, or the email is not confirmed |
| An approved post stays "Late" | Something is paused, the account is disconnected, or step 6 is incomplete. **Edge Functions > publish-worker > Logs** shows whether the worker ran |
| "Check now" shows no new comments | See **Edge Functions > comments-sync > Logs**. An account is checked at most once a minute this way |
| "Not connected to a database yet" on the live site | The values were added after the last deployment, or an old version is live. Run the **Deploy** workflow again |
| Every deployment in Vercel says "Initial commit" | Vercel is building a copy it made of this repository. **Redeploy** repeats that old copy. Use the **Deploy** workflow, which always sends the newest code |
| `npm run check` reports a hosting login | Use the address without random letters. If it still asks, see **Settings > Deployment Protection** in Vercel |
| "Wrong email or password" | Check step 4.3; set a new password from **Authentication > Users** |
