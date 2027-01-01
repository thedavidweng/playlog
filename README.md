# playlog

File-first game library, playtime tracker, and gameplay recording archive linked to your YouTube channel.

Example with the author's library: <https://thedavidweng.github.io/playlog/>

## What It Replaces

Instead of maintaining a flat Notion table where platform IDs, playtime, and scrape notes pile up inside free-text cells, `playlog` stores structured snapshots in Git and compiles a bilingual (EN / 中文) static dashboard on every push and scheduled sync:

- `data/sources/*.json` holds deterministic machine-synced snapshots per platform plus the YouTube video and playlist index (public and unlisted).
- `data/curated/*.yaml` holds personal progress (`playing`, `completed`, ratings, reviews, physical copies, `copyOverrides`, diary entries) and title/bundle/video alias rules. Connectors never overwrite this layer.
- `data/metadata/games-meta.json` caches cover art and official EN/ZH titles.
- `index.html` and `src/web/` build a zero-framework static dashboard deployed to GitHub Pages, alongside automated CSV backups for Backloggd and Infinite Backlog.

## Toolchain & Upstream Ecosystem

`playlog` composes mature upstream CLIs, SDKs, and official APIs rather than maintaining fragile custom scrapers:

| Capability | Upstream Tool / API | Role |
| --- | --- | --- |
| Automated free-game claiming | [`feldorn/free-games-claimer`](https://github.com/feldorn/free-games-claimer) | Companion self-hosted claimer for Epic, GOG, Prime Gaming, and Steam; `playlog` reconciles delivered copies |
| Steam owned & recent | Official Steam Web API + `IStoreBrowseService` | Owned library, playtime, hashed CDN covers, and localized titles |
| Steam Family Sharing | [`DoctorMcKay/node-steam-session`](https://github.com/DoctorMcKay/node-steam-session) | `IFamilyGroupsService` shared library sync with local Steam Guard TOTP bootstrap |
| Xbox Game Pass rotation | Microsoft Game Pass Catalog API (`catalog.gamepass.com` + `displaycatalog.mp.microsoft.com`) | Zero-auth daily active catalog sync with official covers and Xbox Store verification links |
| Xbox play history | [OpenXBL](https://xbl.io/) | Last-played dates and playtime for Xbox titles |
| PlayStation (PSN) | [`achievements-app/psn-api`](https://github.com/achievements-app/psn-api) | Played titles, playtime, and auto-rotated refresh tokens |
| Epic Games Store | [`derrod/legendary`](https://github.com/derrod/legendary) (`legendary-gl`) | Multi-account headless Epic library sync (filtering non-game UE/Fab assets) with official covers and playtime |
| GOG | GOG Galaxy OAuth + `embed.gog.com` | Paginated owned library and playtime sync with auto-rotated refresh tokens |
| Amazon Games App | [`imLinguin/nile`](https://github.com/imLinguin/nile) | Headless Amazon Games delivery library sync |
| Amazon Luna | Amazon Luna Standard Catalog API | Zero-auth active cloud catalog sync with official vertical covers |
| Nintendo Switch | Nintendo OAuth (`session_token`) + Savanna Virtual Game Cards + `znej` Play Activity | Multi-region digital library and playtime sync in CI |
| Ubisoft Connect | Ubisoft Services GraphQL (`AllGames`) | Owned library and playtime sync with automatic session rotation |
| EA App | EA Juno GraphQL (`ownedGameProducts` + `recentGames`) | Owned library and playtime sync |
| Apple Game Center & Switch playtime | [Exophase](https://www.exophase.com/) public JSON API (`uvx --with curl_cffi`) | Local-CLI sync for iOS / Apple Arcade games and achievements (Apple does not track cumulative playtime) plus primary Switch playtime enrichment |
| Meta Quest / Rift | Oculus GraphQL (`graph.oculus.com/graphql`) | Optional owned VR library sync |
| RetroAchievements | [RetroAchievements Web API](https://retroachievements.org/) | Retro mastery and completion sync |
| YouTube | YouTube Data API v3 + [`eat-pray-ai/yutu`](https://github.com/eat-pray-ai/yutu) | Full public and unlisted video and playlist indexing |
| Non-Steam cover art | [SteamGridDB API v2](https://www.steamgriddb.com/) + [Libretro Thumbnails](https://thumbnails.libretro.com/) | Vertical covers and console box art across `psp`, `ps1`–`ps5`, `n64`, `wii`, `wii-u`, `meta-quest`, and `ios` |
| Database links | [Wikidata Query Service](https://query.wikidata.org/) | Exact HowLongToBeat, PCGamingWiki, IGDB, and Wikipedia entries per game |
| Linux support | [ProtonDB](https://www.protondb.com/) + Steam `IStoreBrowseService` | Proton tier, report count, native builds, and Steam Deck rating per game |
| Completion times | [IGDB API](https://api-docs.igdb.com/) (`game_time_to_beats`) | Main story, extras, and completionist averages (HowLongToBeat forbids automated collection, so it is linked, not copied) |
| Secrets & token rotation | [Bitwarden Secrets Manager (`bws`)](https://bitwarden.com/products/secrets-manager/) | Runtime secret injection and OAuth refresh token write-back |

## Privacy Boundary

This repository is public. Readable account labels (for example `Account-A`, `Switch-JP`, `Switch-US`) and purchase prices are kept so duplicate purchases across accounts stay obvious. Emails, order numbers, family-sharing friends' handles, private hostnames, and local file paths are rejected automatically by `mise run validate-data`.

## Quick Start

```sh
mise trust && mise install
bun install
bun run dev
```

Run all local checks before pushing:

```sh
mise run gate
```

## Use It for Your Own Library

Everything about the author's library is in `data/`; the code and workflows have no personal settings.

1. Fork the repository, clone your fork, and delete the author's library: `git rm -r data && git commit -m "chore(data): start my own library" && git push`.
2. In the fork's settings, set **Pages > Source** to **GitHub Actions**. On the **Actions** tab, enable workflows, then enable **Sync Sources**, which GitHub turns off in forks.
3. Add the secrets for the platforms you use, from the [connector matrix](docs/connectors/README.md#connector-matrix). Platforms without a secret are skipped. Game Pass and Luna need none, so their catalogs always sync.
4. Add these repository variables if they apply:
   - `YOUTUBE_CHANNEL_ID`: your channel ID (`UC...`). Needed with `YOUTUBE_API_KEY`, not with `YOUTUBE_OAUTH_JSON`.
   - `STEAM_FAMILY_ACCOUNT`: the account label for Steam Family games. Use a label from `STEAM_ACCOUNT_MAP_JSON`; the default is `Steam-Main`.
5. To get an issue for each video whose game IGDB does not know, add the Twitch secrets, enable **Issues** in the fork, and create a `ready-for-human` label.
6. Run **Sync Sources**. It commits your data and publishes the site.

Put your own statuses, ratings, and title rules in `data/curated/games.yaml`, `aliases.yaml`, and `diary.yaml`. All three are optional; their fields are defined in [src/types.ts](src/types.ts).

## CLI Commands

See [docs/connectors/README.md](docs/connectors/README.md) for the full connector matrix, secret keys, and per-platform refresh runbooks.

```sh
bun run cli sync all          # run all configured CI connectors + live catalogs + metadata
bun run cli sync gamepass     # refresh active Xbox Game Pass catalog & store links
bun run cli sync luna         # refresh active Amazon Luna Standard cloud catalog
bun run cli sync exophase     # local-cli sync for Apple Game Center (ios.json) & Switch playtime
bun run cli sync youtube      # sync public + unlisted YouTube videos and playlists
bun run cli sync linux        # refresh Proton tiers and Steam Deck ratings
bun run cli sync links        # look up database entries for games without links
bun run cli sync igdb         # refresh completion times (needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET)
bun run cli audit-claims      # reconcile Prime/Luna claims against delivery stores
bun run cli export-csv --format backloggd --scope core
bun run cli unmatched         # list videos not mapped to a game
```
