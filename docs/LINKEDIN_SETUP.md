# Connect LinkedIn

For your **own LinkedIn profile**. Written 25 December 2026 from LinkedIn's documentation. I have not clicked through
these screens myself. If one differs, stop there and say what you see.

**Never paste the Client Secret into a chat with Claude.** It is entered only in Supabase, in step 3.

## What works, and what does not

| | |
|---|---|
| Text, photos (up to 20) or one video | Yes |
| Posting by itself at a set time | **No.** LinkedIn's rules forbid using its API "to automate posting". The post waits on **Today**, and you press **Post now** |
| Reading or answering comments | No. LinkedIn does not give this access to new apps |
| A company Page | No. That needs an application by a registered company, with a second LinkedIn app, and LinkedIn decides. Until then, schedule for free [on the Page itself](https://www.linkedin.com/help/linkedin/answer/a1419179) |
| Staying connected | 60 days. The dashboard reminds you a week before |

## 1. Create the app

1. Open <https://www.linkedin.com/developers/apps> and choose **Create app**.
2. Enter a name without "LinkedIn" in it, and a logo (`docs/meta-app-icon.png` works).
3. **LinkedIn Page**: LinkedIn asks for a Page to link the app to. Choose one you manage, or create a free one. PostPilot
   does not post to it.
4. **Privacy policy URL**: `https://YOUR-SITE/privacy`.
5. Accept the terms and create the app.

## 2. Turn on the two products

1. Open the **Products** tab. Request **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**. Both are
   free and meant to be given at once. If LinkedIn asks for a card or a company check, stop and say what it says.
2. Open the **Auth** tab. Under **OAuth 2.0 settings**, add this redirect address exactly, with no slash at the end:

   `https://YOUR-SITE/connect`

3. On the same tab, check that the scopes list `openid`, `profile` and `w_member_social`.

## 3. Enter the two keys in Supabase

In your Supabase project, open **Edge Functions > Secrets** and add:

| Name | Value |
|---|---|
| `LINKEDIN_CLIENT_ID` | **Client ID** from the Auth tab |
| `LINKEDIN_CLIENT_SECRET` | **Primary Client Secret** from the Auth tab |

## 4. Connect

1. In the dashboard, open **Settings** and choose **Connect LinkedIn**.
2. Sign in on LinkedIn and choose **Allow**.
3. Choose the brand it belongs to, then **Connect**.

## 5. Try it

1. Write a short post for the LinkedIn account, choose **Now**, then **Approve and schedule**.
2. Open **Today**. The post is under **Time to post on LinkedIn**. Press **Post now**.
3. Look at your profile in a private window. Delete the post afterwards if it was only a test.

If the answer from LinkedIn gets lost, the post shows **Check needed**. PostPilot cannot look on LinkedIn for you, so look
at your profile yourself and answer the question.

## If something is wrong

| You see | Cause |
|---|---|
| "Not set up yet" | A key from step 3 is missing or misspelled |
| LinkedIn says the redirect address does not match | Step 2.2: it must be the same address you opened, with `/connect` |
| "Your LinkedIn app is missing a product", or LinkedIn says "Bummer, something went wrong" and sends you back | Step 2.1: one of the two products is missing. Both must show as added on the **Products** tab |
| "Connect it again" | 60 days are over, or access was removed on LinkedIn |
| LinkedIn says the version is not active | LinkedIn retires versions after about a year. See the [runbook](RUNBOOK.md#once-a-year) |

To disconnect, use **Settings > Disconnect**. It deletes the key at once. You can also remove the app on LinkedIn under
**Settings & Privacy > Data privacy > Permitted services**.
