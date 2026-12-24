# Setup

Do this once. Never paste a password, secret key or token into a chat with Claude.

## 1. Create the database

1. Sign in at <https://supabase.com/dashboard> and create a project on the **Free** plan. If it asks for a
   card, stop: nothing here should need one.
2. Choose a region near you. Let it generate a database password and save it in your password manager.

## 2. Create the tables

You need Node 22 or later. In this repository on your computer:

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
npx supabase db push
```

`login` opens your browser. `link` lets you pick the project; if a database password is requested, type it there.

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

Open <http://localhost:5173>, sign in, and add a brand in Settings. Hosting on Vercel comes in Phase 6.

## 6. Turn on publishing

After each new phase, update the database first:

```bash
npx supabase db push
```

Then send the workers to your project, one command at a time:

```bash
npx supabase functions deploy publish-worker
```

```bash
npx supabase functions deploy comments-sync
```

```bash
npx supabase functions deploy reply-worker
```

```bash
npx supabase functions deploy mcp --no-verify-jwt
```

In **SQL Editor**, tell the timer where the workers are. Use your own project URL, with no slash at the end:

```sql
update private.worker_settings set project_url = 'https://YOUR-PROJECT.supabase.co';
```

The timer's own secret is created inside the database, so there is no key to copy.

To try it, add a test account in Settings, write a post, choose **Now**, then **Approve and schedule**. It should
show as Published in the Calendar within two minutes. Test accounts publish nowhere.

To try comments, add an FAQ rule in Settings, open **Comments > Try it with a test comment**, add one, then press
**Check now**.

## 7. Connect Claude

Follow [DUET_SETUP.md](DUET_SETUP.md).

## If something is wrong

| You see | Cause |
|---|---|
| "Not connected to a database yet" | `.env.local` is missing or incomplete; restart `npm run dev` after editing it |
| "This address is not on the allow list" | Step 3 was skipped or the address differs, or the email is not confirmed |
| An approved post stays "Late" | Something is paused, the account is disconnected, or step 6 is incomplete. **Edge Functions > publish-worker > Logs** shows whether the worker ran |
| "Check now" shows no new comments | See **Edge Functions > comments-sync > Logs**. An account is checked at most once a minute this way |
| "Wrong email or password" | Check step 4.3; set a new password from **Authentication > Users** |
