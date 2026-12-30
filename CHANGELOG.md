# Changelog

## Unreleased

- **YouTube.** Connect your own channels and publish one video for each post, at its time. The first line of the text is the
  title. A video goes up as private and becomes public only when the approved post is sent. Comments on YouTube are not
  collected. Set it up with [docs/YOUTUBE_SETUP.md](docs/YOUTUBE_SETUP.md). Needs the migrations `20270101001400_youtube.sql`
  and `20270101001500_youtube_rules.sql`, all functions deployed again, and the secrets `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET`.
- **Clearer connection errors.** When LinkedIn, Facebook or Google stops a sign-in, the dashboard gives the reason. Before, it
  always said that you did not allow access.
- **Photos and videos from an MCP client.** Claude can send a file or import one from a public address, and attach files in
  order to each version of a post, so accounts can have different photos. New tools: `request_media_upload`,
  `confirm_media_upload`, `import_media_from_url`, `list_media` and `delete_media`. They replace `create_upload_link`,
  `add_media` and `remove_media`. `create_post_draft` and `update_post_draft` take `media`. Every post still waits for the
  owner's approval.
- Files are private now, and open only through links that stop working.
- MOV videos are accepted, and a video's index is moved to the front, as Instagram asks.
- Needs the migration `20261230001200_version_media.sql` and all functions deployed again.
- **Any number of posts in a day, on every platform.** Claude may propose any time, not only a free slot, and posts need no
  gap between them. Settings can add a posting time to every day at once, and copy the posting times of one account to
  others, also of another brand. Needs the migration
  `20261231001300_any_time.sql` and the `mcp` function deployed again.
