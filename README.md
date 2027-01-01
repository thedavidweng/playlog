# playlog

File-first game library, playtime tracker, and gameplay recording archive linked to your YouTube channel.

Example with the author's library: <https://thedavidweng.github.io/playlog/>

## How It Works

`playlog` stores structured snapshots in Git and compiles a bilingual (EN / 中文) static dashboard on every push and scheduled sync:

- `playlog.yaml` lists the platforms and features that are turned on.
- `data/sources/*.json` holds deterministic machine-synced snapshots per platform plus the YouTube video and playlist index (public and unlisted).
- `data/curated/*.yaml` holds personal progress (`playing`, `completed`, ratings, reviews, physical copies, `copyOverrides`, diary entries) and title/bundle/video alias rules. Connectors never overwrite this layer.
- `data/metadata/games-meta.json` caches cover art and official EN/ZH titles.
- `index.html` and `src/web/` build a zero-framework static dashboard deployed to GitHub Pages, alongside automated CSV backups for Backloggd and Infinite Backlog.

## Toolchain & Upstream Ecosystem

`playlog` composes mature upstream CLIs, SDKs, and official APIs rather than maintaining fragile custom scrapers:

| Capability | Upstream Tool / API | Role |
| --- | --- | --- |
| Automated free-game claiming | [`feldorn/free-games-claimer`](https://github.com/feldorn/free-games-claimer) | Companion self-hosted claimer for Epic, GOG, Prime Gaming, and Steam |
| Steam owned & recent | Official Steam Web API + `IStoreBrowseService` | Owned library, playtime, hashed CDN covers, and localized titles |
| Steam Family Sharing | [`DoctorMcKay/node-steam-session`](https://github.com/DoctorMcKay/node-steam-session) | `IFamilyGroupsService` shared library sync with automatic token renewal |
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

1. Press **Use this template > Create a new repository**. Make it public, unless your GitHub plan has Pages for private repositories.
2. In the new repository's settings, set **Pages > Source** to **GitHub Actions**.
3. Open [playlog.yaml](playlog.yaml) and put a `#` in front of each platform or feature you do not want.
4. Add the secrets named next to the lines you kept. The [connector matrix](docs/connectors/README.md#connector-matrix) says how to get them. A line without its secrets is skipped.
5. Add these repository variables if they apply:
   - `YOUTUBE_CHANNEL_ID`: your channel ID (`UC...`). Needed with `YOUTUBE_API_KEY`, not with `YOUTUBE_OAUTH_JSON`.
   - `STEAM_FAMILY_ACCOUNT`: the account label for Steam Family games. Use a label from `STEAM_ACCOUNT_MAP_JSON`; the default is `Steam-Main`.
6. If you keep `unknown-games`, create a `ready-for-human` label.
7. On the **Actions** tab, run **Sync Sources**. It commits your data and publishes the site. After that it runs every day.

> [!WARNING]
> Your copy starts with the author's library. The first **Sync Sources** you run by hand deletes everything in `data/`, including changes you made there, and shows a warning with the command to get it back. Until then the daily run stops without changing anything. On your own computer, `bun run cli sync` asks before it deletes.

A fork works too, but there you first have to enable the workflows on the **Actions** tab, and **Issues** in the settings.

### Turn Something Off

```yaml
sources:
  - steam
  # - epic
```

Epic stops syncing and its games leave the site. Its file stays in `data/sources/`, so removing the `#` brings them back. No other file needs a change, and every line can be turned off on its own.

### Add a Platform

Add `src/sources/<name>.ts`, a `- <name>` line in `playlog.yaml`, and its secrets to the `env` list in [sync.yml](.github/workflows/sync.yml). The file exports the secrets it needs and a `sync` function that writes `data/sources/<name>.json`; [meta-quest.ts](src/sources/meta-quest.ts) is a short example. A new storefront also needs an entry in `Platform` in [src/types.ts](src/types.ts), where the type checker then points to the missing labels.

After the first sync, put your own statuses, ratings, and title rules in `data/curated/games.yaml`, `aliases.yaml`, and `diary.yaml`. All three are optional; their fields are defined in [src/types.ts](src/types.ts).

## CLI Commands

See [docs/connectors/README.md](docs/connectors/README.md) for the full connector matrix, secret keys, and per-platform refresh runbooks.

```sh
bun run cli sync all                # everything turned on in playlog.yaml
bun run cli sync steam links        # only these, even when they are turned off
bun run cli unmatched               # list videos not mapped to a game
bun run cli unknown-games --dry-run # list video-only games that IGDB does not know
bun run build:data                  # write the catalog and CSV files to public/data
```

## License

[MIT](LICENSE)
