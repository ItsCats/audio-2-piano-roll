# Piano tutorials for YouTube

Makes piano tutorial videos from free recordings with the app itself and posts one every weekday on @Piano2Vision
(`.github/workflows/youtube.yml`).

- **Saturday:** the next 5 pieces of `pieces.json` are made. Each is a run artifact `yt-<piece>`: the video, the thumbnail,
  the title and description (`meta.json`) and `sheet.jpg` with 12 frames.
- **Check:** `make.mjs` stops a video that is the wrong size or length, goes silent, or doesn't follow the recording's
  loudness. Then someone looks it over and starts the workflow with **approve**, the pieces and the run's number.
- **Monday to Friday, from 20:17 UTC:** (tried every half hour until 22:47, because GitHub can start a schedule late or skip
  it; at most one goes up a day, counted from noon to noon UTC) the first approved piece that hasn't been posted goes up, public. Nothing approved,
  nothing posted. **post** does it by hand.

What was approved and posted is kept as git tags (`yt/ok/<piece>/<run>`, `yt/posted/<piece>`). To make a posted piece again,
delete its `yt/posted` tag.

## Recordings
Only ones whose own page says public domain, CC0 or CC BY, put there by the people who made them. Labels on the Internet
Archive are often wrong (a famous label's album marked "public domain"): no page from the maker, no video. Never from
YouTube, streaming or CDs. No NC, ND or SA licenses. The High accuracy model is used because its weights are CC BY; Fast and
Normal were trained on MAESTRO, which is for non-commercial use.

## Connecting the channel (once)
1. Signed in with the Google account that manages the channel, make a project: https://console.cloud.google.com/projectcreate.
   In https://console.cloud.google.com/auth/overview press **Get started** and choose the audience **External** (not Google's
   Personal mode: @Piano2Vision is a Brand Account, and Personal mode only lets the Google Account itself in, error
   `client_user_mismatch`). Then **Audience → Publish app**: while it is in testing, the login stops after 7 days.
2. **Clients → Create client → Web application**, with the redirect address `https://developers.google.com/oauthplayground`; keep the
   client ID and secret. Turn on the **YouTube Data API v3** in the same project:
   https://console.cloud.google.com/apis/library/youtube.googleapis.com
3. Open https://developers.google.com/oauthplayground, the gear, **Use your own OAuth credentials**, and enter both. In step 1
   type the scope `https://www.googleapis.com/auth/youtube.upload` and authorize; choose the Piano2Vision channel (the warning
   "Google hasn't verified this app" is about this very project: Advanced → Go to). In step 2 press
   **Exchange authorization code for tokens** and keep the refresh token.
4. GitHub → the repository → Settings → Secrets and variables → Actions → New repository secret: `YOUTUBE_CLIENT_ID`,
   `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`. Nowhere else.
5. Custom thumbnails need a verified phone number: https://www.youtube.com/verify
6. Run the workflow with **check-login**.

The keys can only upload. To cut the bot off: https://myaccount.google.com/connections
