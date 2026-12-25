# Connect Facebook and Instagram

Written 24 December 2026 from Meta's documentation. I have not clicked through these screens myself, and Meta
renames them often. If a screen differs, stop there and say what you see.

**Never paste the App Secret or any access token into a chat with Claude.** IDs and error messages are fine, but
remove any `access_token=...` from them first.

## The open question

Posts made by an unpublished Meta app are visible only to people with a role on the app. Meta's pages disagree
about whether a *published* app may post publicly without App Review, even for its owner. Step 9 answers that with one
real post on each platform. Everything here is free. If Meta asks for payment, stop.

## Before you start

- You have full control of the Facebook Page, and it is published.
- The Instagram account is public and is a **professional** account (Business or Creator). Change this in the
  Instagram app under **Settings > Account type and tools**.
- The Instagram account is linked to that Page (**Page settings > Linked accounts**, or Meta Business Suite).
- Two-factor authentication is on for your Facebook account.

Use a test Page and test Instagram account if you have them. The test makes one public post on each.

**Several businesses:** use one Meta app for all of them, not one each. The same Facebook account needs full control of
every Page. They must be your own businesses: working for clients brings Meta's business verification and App Review.

## 1. Check the public pages

Meta needs three public pages. They are part of the dashboard. Open each one in a private window, without signing in:

- `https://YOUR-SITE/privacy`
- `https://YOUR-SITE/terms`
- `https://YOUR-SITE/data-deletion`

Read them, and change anything that is not true for you: they are `privacy.html`, `terms.html` and `data-deletion.html`.
To show your name and an email address on them, add two **variables** in GitHub under **Settings > Secrets and variables >
Actions > Variables**, then run the **Deploy** workflow. Both become public:

| Name | Example | Without it |
|---|---|---|
| `VITE_LEGAL_NAME` | Your name or business name | "its owner" |
| `VITE_LEGAL_EMAIL` | An address you read | "send a private message to the Facebook Page or Instagram account" |

These pages describe what the software does. They are not legal advice.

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
business portfolio. Add them only if publishing or comments on Instagram fail with an error about permissions: see
"If something is wrong" below. `publish_video` is not needed.

If you see only **API setup with Unified login**, stop and tell me. Do not use the `instagram_business_...` permissions: they belong to a different login.

## 4. Fill in the basic settings

Under **App settings > Basic**:

| Field | Value |
|---|---|
| Privacy Policy URL | `https://YOUR-SITE/privacy` |
| Terms of Service URL | `https://YOUR-SITE/terms` |
| User data deletion | Instructions URL: `https://YOUR-SITE/data-deletion` |
| App icon | `docs/meta-app-icon.png` from this repository |
| Category | Business and Pages, or the closest one |
| App purpose | Yourself or your own business |

Keep this screen open for step 7.

## 5. Publish the app

Choose **Publish** in the left menu, review the requirements, and publish. Do **not** submit for App Review.

If Meta insists on business verification or App Review first, stop and tell me the exact wording. One Meta page
says a verified business is required to publish; another says it is not.

## 6. Add the redirect address

After you sign in, Facebook may send you back only to an address on this list.

1. In the left menu, open **Facebook Login for Business > Settings**. If the menu says **Facebook Login**, use that.
2. Under **Valid OAuth Redirect URIs**, add this exactly, with no slash at the end:

   `https://YOUR-SITE/connect`

3. Leave **Client OAuth login**, **Web OAuth login**, **Enforce HTTPS** and **Strict mode** on. Save.

## 7. Enter the two keys in Supabase

In your Supabase project, open **Edge Functions > Secrets** and add:

| Name | Value |
|---|---|
| `META_APP_ID` | **App ID**, from **App settings > Basic** in Meta |
| `META_APP_SECRET` | **App secret**, from the same screen. Choose **Show** |

## 8. Connect

1. Update your project first if you have not done it since this feature was added:

   ```bash
   npx supabase db push --remote
   ```

   ```bash
   npx supabase functions deploy --no-verify-jwt
   ```

2. In the dashboard, open **Settings** and choose **Connect Facebook and Instagram**.
3. Sign in on Facebook. Select **all** the Pages and Instagram accounts you want to use, for every business, and leave
   every permission on.
4. Back in the dashboard, choose the brand for each account, then **Connect**.

To add another Page later, do the same again and select it as well. Keep the others selected, or Facebook may take their
access away.

## 9. Publish one real post on each

1. Write a short post with one photo, choose the Page and the Instagram account, choose **Now**, then **Approve and
   schedule**. Both should show as Published in the Calendar within about two minutes.
2. You can see your own posts either way, so your own account proves nothing. Copy each post's link and open it in a
   private window where you are **not** signed in. If a login wall blocks the view, ask someone with no role on the app
   or the Page to look from their own account.
3. Write a comment on each post from another account. Open **Comments** and press **Check now**. Answer it.
4. If you have Pages in a second business portfolio, repeat this with one of them. Meta's pages do not say whether one
   app may post for another portfolio's Page when the same person controls both.
5. Delete the test posts on the platforms when done.

| Result | What happens next |
|---|---|
| A stranger can see both posts | Finished |
| Published, but a stranger cannot see them | The app is not published (step 5), or it needs App Review. Tell me |
| Something failed | Tell me the text of the error, with any token removed |

## If something is wrong

| You see | Cause |
|---|---|
| "Not set up yet" in the dashboard | A key from step 7 is missing or misspelled |
| Facebook says the URL is blocked or not allowed | Step 6: it must be the same address you opened, with `/connect` |
| "No accounts found" | No Page was selected, or you do not have full control of it |
| The Page is listed, but not its Instagram account | The Instagram account is not professional, or not linked to that Page |
| "You did not allow everything" | Connect again and leave every permission on |
| Instagram refuses because of a permission, although all are on | Your access to the Page comes through a business portfolio. Add `ads_read` in step 3. Then make a configuration under **Facebook Login for Business > Configurations** with the permissions from step 3, `business_management` and `ads_read`, and add its ID in Supabase as `META_CONFIG_ID`. Connect again |
| "The connection has ended" | You changed your Facebook password, or removed the app. Choose **Connect again** |

To disconnect, use **Settings > Disconnect** next to the account. It deletes the key at once. To remove the app from your
Facebook account as well, use **Business Integrations** in your Facebook settings.

## Sources

Checked 24 and 25 December 2026: [create an app](https://developers.facebook.com/documentation/development/create-an-app),
[Pages use case](https://developers.facebook.com/documentation/pages-api/create-an-app),
[Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app),
[basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings),
[Pages API](https://developers.facebook.com/documentation/pages-api/getting-started),
[Instagram publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing),
[Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business),
[login security](https://developers.facebook.com/docs/facebook-login/security).
