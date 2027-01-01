# YouTube Connector

Indexes public and unlisted videos, livestreams, and playlists from your YouTube channel into `data/sources/youtube.json`.

## CI Automated (YouTube Data API v3)

Required `bws` / GitHub Actions key (choose one):
- `YOUTUBE_OAUTH_JSON` (recommended): OAuth credentials (`{"client_id":...,"client_secret":...,"refresh_token":...}`) so unlisted recordings sync alongside public uploads in CI.
- `YOUTUBE_API_KEY`: read-only API key restricted to YouTube Data API v3 (public uploads only). Also set the `YOUTUBE_CHANNEL_ID` repository variable to your channel ID (`UC...`), and export it in your shell for local runs.

Run locally with `bws` (`BWS_ACCESS_TOKEN` exported per `docs/agents/environment.md`):

```sh
bws run -- bun run cli sync youtube
```

## Local Fallback (`yt-dlp`, Zero API Key)

When refreshing locally without YouTube API credentials, dump flat JSON with `yt-dlp` into `.scratch/youtube-raw.json`, including your `channelId`, and run:

```sh
bun run cli sync youtube --from-raw .scratch/youtube-raw.json
bun run cli unmatched
```

## Video-to-Game Linking

1. Explicit overrides in `data/curated/aliases.yaml` (`videoIdToGame`, `playlistToGame`, `videoPrefixToGame`) win first. Map non-game uploads (intros, tutorials) to `null`.
2. Playlist names (stripping `— Clips` / `— Edited`) and video titles (stripping `Pt. N`, `YYYY-MM-DD`, `Demo`, `Campaign`, `Co-op`) match existing catalog titles automatically.
3. Remaining gameplay videos create `recorded_only` entries so games played via console discs, VR, or mobile still appear in the dashboard.
4. Run `bun run cli unmatched` after syncing to audit any new titles that need an alias rule.
5. After each CI sync, `bun run cli report-unknown-games` looks up every `recorded_only` game on IGDB by exact name and opens one issue for each name it does not find. Games listed in `data/curated/games.yaml` are skipped, and a closed issue is not opened again. Add `--dry-run` to print the issues instead. A wrong name that happens to match another game on IGDB is not caught.
