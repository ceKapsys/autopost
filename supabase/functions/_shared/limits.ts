/**
 * Every limit on what a post can hold, with its source. Checked on 25 December 2026, YouTube on 30 December; docs/LIMITS.md has the notes.
 *
 * The database has the last word and keeps the same numbers in private.limits(). To change one, change it here and
 * in a new migration. A test fails when the two differ.
 */
export const MEDIA_LIMITS = {
  /** Ours. Every photo is made smaller anyway, and the free plan gives a function little memory for larger ones. */
  photo_mb: 15,
  /** The most a file can have on Supabase Free. https://supabase.com/docs/guides/storage/uploads/file-limits */
  video_mb: 50,
  /** Fixed by Supabase. https://supabase.com/docs/guides/storage/uploads/faq */
  link_hours: 2,
  /** Ours. How long a file that was announced may take to arrive. */
  pending_hours: 24,
  /** Ours. How many files Claude can add to one brand in an hour. */
  files_per_hour: 60,
  /** Ours: 80% of the 1 GB on Supabase Free, so the owner always has room. https://supabase.com/pricing */
  stored_mb: 819,

  /** The figure everyone gives. Facebook states none: https://developers.facebook.com/docs/graph-api/reference/page/feed */
  facebook_text: 63206,
  /** https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media */
  instagram_text: 2200,
  /** "Posts can contain up to 3,000 characters." https://www.linkedin.com/help/linkedin/answer/a528176 */
  linkedin_text: 3000,
  /** https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media */
  instagram_hashtags: 30,
  /** "maximum length of 100 characters", and 5,000 for the description. https://developers.google.com/youtube/v3/docs/videos */
  youtube_title: 100,
  /** Same page. */
  youtube_text: 5000,

  /** The page now says 20, others still say 10. The lower one always works. https://developers.facebook.com/docs/instagram-platform/content-publishing */
  instagram_items: 10,
  /** https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/multiimage-post-api */
  linkedin_items: 20,
  /** 4:5. https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media */
  instagram_tallest: 0.8,
  /** 1.91:1. Same page. */
  instagram_widest: 1.91,
  /** Pixels. Same page, under Reel specifications. */
  instagram_video_width: 1920,
}

/** The rest is checked where a file comes in, before the database hears of it. */
export const FILE_LIMITS = {
  /** What Instagram keeps of a photo. https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media */
  photo_width: 1440,
  /** Ours. A function has 256 MB of memory, and each pixel takes 4 bytes several times over. https://supabase.com/docs/guides/functions/limits */
  photo_pixels: 16_800_000,
  /** Instagram: 3 seconds to 15 minutes, same page. LinkedIn: 3 seconds to 30 minutes. https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api */
  video_seconds: [3, 900],
  /** H.264 and HEVC, the two that Instagram names. Same page, under Reel specifications. */
  video_codecs: ['avc1', 'avc3', 'hvc1', 'hev1', 'dvh1', 'dvhe'],
  /** Ours. */
  redirects: 3,
  download_seconds: 60,
}

export const MB = 1024 * 1024
/** How long a link to a stored file works: for people who look at it, and for a platform that fetches it. */
export const PREVIEW_SECONDS = 3600
export const PLATFORM_SECONDS = 6 * 3600
