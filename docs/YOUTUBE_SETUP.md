# Connect YouTube

For your **own YouTube channels**. Written 30 December 2026 from Google's documentation. I have not clicked through these
screens myself. If one differs, stop there and say what you see.

**Never paste the client secret into a chat with Claude.** It is entered only in Supabase, in step 4.

**It should cost nothing.** Google's pages name no price for this, and ask for no card. If a screen asks for a card or a
"billing account", stop and say so.

## What works, and what does not

| | |
|---|---|
| One video, up to 50 MB and 15 minutes | Yes, at its set time, after you approved it |
| Title and description | Yes. The first line of the text is the title (100 characters), the rest is the description (5,000). The signs `<` and `>` are not allowed |
| Shorts | A square or upright video of up to 3 minutes becomes a Short by itself |
| Photos or text alone | No. Google opens community posts to a few partners only |
| Reading or answering comments | Not built |
| A thumbnail of your own, playlists | Not built. Add them in YouTube Studio |
| Staying connected | No end date, as long as something is posted at least once in 6 months |

A video first goes up as **private**. PostPilot makes it public only when YouTube has finished with it, usually within a few
minutes.

## 1. Make a project and turn on the YouTube interface

1. Open <https://console.cloud.google.com/projectcreate> with the Google account that owns or manages your channels.
2. Enter the name `PostPilot` and choose **Create**. Leave the billing account empty if it asks.
3. Open <https://console.cloud.google.com/apis/library/youtube.googleapis.com>, check that the new project is chosen at the
   top, and choose **Enable** for **YouTube Data API v3**.

## 2. Say who may use it

1. Open <https://console.cloud.google.com/auth/overview> and choose **Get started**.
2. Enter the app name `PostPilot` and your email.
3. Under **Audience**, choose **Personal**. Then only the Google account you are signed in with can use the app, Google does
   not review it, and the connection does not end after 7 days.
4. Finish the form.

**Personal cannot be changed later.** If your channels belong to different Google accounts, see
[below](#channels-of-different-google-accounts) first.

## 3. Create the keys

1. Open <https://console.cloud.google.com/auth/clients> and choose **Create client**. (If step 2 already asked for this, go
   on there.)
2. Application type: **Web application**.
3. Under **Authorized redirect URIs**, add this address exactly, with no slash at the end:

   `https://YOUR-SITE/connect`

   If Google says that the domain is not authorized, add your main domain, such as `example.com`, under **Branding >
   Authorized domains**, and try again.
4. Choose **Create**. A box shows the client ID and the client secret. **Google shows the whole secret only this once**, so
   keep the box open and do step 4 now.

## 4. Enter the two keys in Supabase

In your Supabase project, open **Edge Functions > Secrets** and add:

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | The client ID. It ends in `.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | The client secret |

## 5. Answer YouTube's question about children

YouTube wants to know whether videos are made for children. PostPilot does not answer that for you: YouTube uses what your
channel says.

1. Open <https://studio.youtube.com>, then **Settings > Channel > Advanced settings**.
2. Under **Audience**, choose what is true for your channel, and save. Do this for each channel.

**AI videos:** if a video looks real but was made or changed with AI, YouTube asks you to say so. In YouTube Studio, open the
video's details and answer the question about altered content.

## 6. Connect

1. In the dashboard, open **Settings** and choose **Connect YouTube**.
2. Choose your Google account. If you have several channels, Google asks which one: choose one.
3. If there is a box about YouTube, tick it. Then continue.
4. Choose the brand it belongs to, then **Connect**.
5. For another channel, choose **Connect YouTube** again and pick the other one.

## 7. Try it

1. Write a post for the YouTube account with one short video, choose **Now**, then **Approve and schedule**.
2. Wait a few minutes, then look at the channel in a private window. Delete the video afterwards if it was only a test.

## Channels of different Google accounts

A **Personal** app works for one Google account. For more, choose **External** in step 2, and then, under **Audience**,
**Publish app**. Google asks for your site's address, `https://YOUR-SITE/privacy` and `https://YOUR-SITE/terms`, and wants to
see that the domain is yours. When you connect, Google warns that it has not checked the app. That is expected for an app of
your own: continue only if the app name and your own site's address are shown.

Do not leave the app in **Testing**: then every connection ends after 7 days.

## If something is wrong

| You see | Cause |
|---|---|
| "Not set up yet" | A key from step 4 is missing or misspelled |
| `redirect_uri_mismatch` | Step 3.3: it must be the same address you opened, with `/connect`. A change can take from 5 minutes to a few hours |
| `client_user_mismatch` | A **Personal** app, and another Google account than the one that made it |
| "has not been used in project … or it is disabled" | Step 1.3: the YouTube interface is not turned on |
| "There is no YouTube channel here" | The Google account, or the choice you made, has no channel |
| "Connect it again" | Access was removed at Google, or nothing was posted for 6 months |
| "Google did not allow access to your YouTube videos" | The box in step 6.3 was not ticked |
| The video stays private | The post failed or was paused before the last step. **Today** says why. Delete a leftover private video in YouTube Studio |

Google deletes keys that were not used for 6 months, and sends an email 30 days before.

To disconnect, use **Settings > Disconnect**. It deletes the key at once. You can also remove the app on
[Google's security settings page](https://security.google.com/settings/security/permissions).
