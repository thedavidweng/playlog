# YouTube @ChannelGWD Connector

Indexes all videos, livestreams, and playlists from [YouTube @ChannelGWD](https://www.youtube.com/@ChannelGWD) (`UCWbqCQfRhgs9BGisiivpLsw`) into `data/sources/youtube-gwd.json`.

## Tier A: CI Automated (YouTube Data API v3)

Required `bws` key (project `Games`):
- `YOUTUBE_API_KEY` (read-only API key restricted to YouTube Data API v3; one full sync of ~460 videos and ~110 playlists consumes ~20–30 quota units out of 10,000 daily free units).

Run locally:

```sh
BWS_ACCESS_TOKEN="$(cat ~/.config/bws/agents-access-token)" \
  bws run -- bun run cli sync youtube
```

## Local Fallback (`yt-dlp`, Zero API Key)

When refreshing locally without a YouTube API key, dump flat JSON with `yt-dlp` into `.scratch/youtube-raw.json` and run:

```sh
bun run cli sync youtube --from-raw .scratch/youtube-raw.json
bun run cli unmatched
```

## Video-to-Game Linking

1. Explicit overrides in `data/curated/aliases.yaml` (`videoIdToGame`, `playlistToGame`, `videoPrefixToGame`) win first. Map non-game uploads (intros, tutorials) to `null`.
2. Playlist names (stripping `— Clips` / `— Edited`) and video titles (stripping `Pt. N`, `YYYY-MM-DD`, `Demo`, `DMZ`, `Campaign`, `Co-op`) match existing catalog titles automatically.
3. Remaining gameplay videos create `recorded_only` entries so games played via PlayStation, VR, Game Pass, or physical discs still appear in the dashboard.
4. Run `bun run cli unmatched` after syncing to audit any new titles that need an alias rule.
