# Meta setup and visibility test

Written 24 December 2026 from Meta's documentation. I have not clicked through these screens myself, and Meta
renames them often. If a screen differs, stop there and say what you see.

**Never paste the App Secret or any access token into a chat with Claude.** IDs and error messages are fine, but
remove any `access_token=...` from them first.

## What this settles

Posts made by an unpublished Meta app are visible only to people with a role on the app. Meta's pages disagree
about whether a *published* app may post publicly without App Review, even for its owner. This test answers that
before Phase 3 is built. Everything here is free. If Meta asks for payment, stop.

## Before you start

- You have full control of the Facebook Page, and it is published.
- The Instagram account is public and is a **professional** account (Business or Creator). Change this in the
  Instagram app under **Settings > Account type and tools**.
- The Instagram account is linked to that Page (**Page settings > Linked accounts**, or Meta Business Suite).
- Two-factor authentication is on for your Facebook account.

Use a test Page and test Instagram account if you have them. The test makes one public post on each.

**Several businesses:** use one Meta app for all of them, not one each. The same Facebook account needs full control of
every Page. They must be your own businesses: working for clients brings Meta's business verification and App Review.

## 1. Put the legal page online

Meta needs public privacy, terms and data-deletion links. They are in `legal.html`. Read it first and change
anything that is not true for you. If your dashboard is already online, so is this page: open
`https://YOUR-SITE/legal.html` and go to step 2. If not, on your computer, in this repository:

```bash
npm install
```

```bash
npx vercel --prod
```

Sign in with a free **Hobby** account and accept the suggested settings. Then open
`https://YOUR-SITE/legal.html` in a private window. It must load without a login. If Vercel asks for
one, use the production address without random letters, or check **Settings > Deployment Protection**.

The dashboard itself will say "Not connected to a database yet". That is expected.

## 2. Create the app

1. Go to <https://developers.facebook.com/apps/creation/>. Register as a developer if asked.
2. **App details**: use a name without "Facebook", "FB", "Insta" or similar words, plus your email.
3. **Use cases**: choose exactly two, **Manage everything on your Page** and **Manage messaging & content on
   Instagram**. Choose none about ads or catalogs: ads do not need this app (see [ADS_SETUP.md](ADS_SETUP.md)). Meta
   says a use case cannot be removed once added, so if you added others, make a new app.
4. **Business**: connect the business portfolio that holds your Page and Instagram account. If you have none,
   choose **I don't want to connect a business portfolio yet**. With several portfolios, choose your main business.
5. Finish, then choose **Go to dashboard**.

## 3. Add only these permissions

Open **Use cases** and choose **Customise** on each one:

- **Manage everything on your Page**: choose **Add** next to the `pages_` permissions below.
- **Manage messaging & content on Instagram**: open **API setup with Facebook login** on the left and add the permissions
  for content, not messaging. Then add `instagram_manage_comments` under **Permissions and features**. Meta allows one
  setup per app, so do not choose **Instagram login**.

| Permission | Used for |
|---|---|
| `pages_show_list` | Listing your Pages |
| `pages_read_engagement` | Reading your Page's posts; also required for Instagram publishing |
| `pages_manage_posts` | Publishing to the Page |
| `pages_read_user_content` | Reading comments on the Page |
| `pages_manage_engagement` | Replying to comments on the Page |
| `instagram_basic` | Finding the linked Instagram account |
| `instagram_content_publish` | Publishing to Instagram |
| `instagram_manage_comments` | Reading and replying to Instagram comments |

`business_management` and `public_profile` are added by Meta and cannot be removed. Do not add messaging
permissions. Meta says `ads_management` and `ads_read` may be needed if your access to the Page comes through a
business portfolio. Add them only if step 6 fails with an error that names them. `publish_video` is not needed for
this test; Phase 3 will confirm whether Page videos need it.

If you see only **API setup with Unified login**, stop and tell me. Do not use the `instagram_business_...` permissions: they belong to a different login.

## 4. Fill in the basic settings

Under **App settings > Basic**:

| Field | Value |
|---|---|
| Privacy Policy URL | `https://YOUR-SITE/legal.html#privacy` |
| Terms of Service URL | `https://YOUR-SITE/legal.html#terms` |
| User data deletion | Instructions URL: `https://YOUR-SITE/legal.html#deletion` |
| App icon | `docs/meta-app-icon.png` from this repository |
| Category | Business and Pages, or the closest one |
| App purpose | Yourself or your own business |

Leave the App Secret hidden. It is not needed yet.

## 5. Publish the app

Choose **Publish** in the left menu, review the requirements, and publish. Do **not** submit for App Review.

If Meta insists on business verification or App Review first, stop and tell me the exact wording. One Meta page
says a verified business is required to publish; another says it is not.

## 6. Make two test posts

Open the [Graph API Explorer](https://developers.facebook.com/tools/explorer). It keeps the token in your browser.

**Facebook**

1. Select your app, then **User or Page > Get User Access Token**. Add the eight permissions above, choose
   **Generate Access Token**, and select the Page and Instagram account you are testing. With several businesses, select
   all of their Pages and Instagram accounts.
2. Set the method to GET, enter `me/accounts?fields=id,name`, and submit. Every Page you selected should be listed. Note
   the ID of the one you are testing.
3. Under **User or Page**, select your Page.
4. Set the method to POST, enter `PAGE_ID/feed`, add a parameter `message` with the value `Test post`, and submit.

**Instagram** (keep the Page selected)

1. GET `PAGE_ID?fields=instagram_business_account`. Note the ID inside `instagram_business_account`.
2. POST `INSTAGRAM_ID/media` with `image_url` = `https://YOUR-SITE/test-image.jpg` and
   `caption` = `Test post`. Note the ID returned.
3. Wait about 30 seconds. POST `INSTAGRAM_ID/media_publish` with `creation_id` = that ID.

**Several business portfolios**

Do both tests for your main business, and again for one Page and Instagram account that belong to a different portfolio.
Meta's pages do not say whether one app may post for another portfolio's Page when the same person controls both.

## 7. Check as a stranger

You can see your own posts either way, so your own account proves nothing.

1. Copy each post's link.
2. Open both in a private window where you are **not** signed in. If a login wall blocks the view, ask someone with
   no role on the app or the Page to look from their own account.
3. Delete the two test posts when done.

## 8. Tell me

- Facebook post: visible to a stranger, yes or no?
- Instagram post: visible to a stranger, yes or no?
- With several portfolios: did the second one work too, and was every Page listed in step 6?
- Any step that failed, with the error text and any token removed.

| Result | What happens next |
|---|---|
| Both visible | Phase 3 can go ahead as planned |
| Published, but not visible | The app needs App Review; I will explain the options before building Phase 3 |
| Could not publish the app | Same, starting from Meta's exact wording |

## Later, in Phase 3

You will add a redirect address under **Facebook Login for Business > Settings**, and enter the App ID and App
Secret in Supabase's **Edge Function Secrets** screen. The exact values will be added here then.

## Sources

Checked 24 December 2026: [create an app](https://developers.facebook.com/documentation/development/create-an-app),
[Pages use case](https://developers.facebook.com/documentation/pages-api/create-an-app),
[Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app),
[basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings),
[Pages API](https://developers.facebook.com/documentation/pages-api/getting-started),
[Instagram publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing).
