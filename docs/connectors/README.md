# Connector Runbooks

All major platforms run unattended in GitHub Actions (`ubuntu-slim`) via [sync.yml](../../.github/workflows/sync.yml) using mature upstream CLIs and SDKs, with rotated OAuth tokens written back automatically to Bitwarden Secrets Manager (`bws`) and/or repository secrets.

## Connector Matrix

| Source | Upstream Engine | File | Secret Key(s) | Token Rotation |
| --- | --- | --- | --- | --- |
| Steam owned & recent | Official Steam Web API + public profile | `data/sources/steam.json` | `STEAM_API_KEY`, `STEAM_ACCOUNT_MAP_JSON` | Static |
| Steam Family Sharing | `steam-session` (`IFamilyGroupsService`) | `data/sources/steam.json` (`family_shared`) | `STEAM_FAMILY_REFRESH_TOKEN` | Auto-renewed & written back |
| Xbox Game Pass (live) | Microsoft Game Pass Catalog API | `data/sources/xbox-gamepass.json` | None (public API) | None |
| Xbox owned play history | OpenXBL (`xbl.io`) | `data/sources/xbox.json` | `OPENXBL_API_KEY` | Static |
| PlayStation (PSN) | `psn-api` (`getUserPlayedGames`) | `data/sources/playstation.json` | `PSN_AUTH_JSON` | Auto-rotated (~60d NPSSO re-seed) |
| Epic Games Store | `legendary-gl` (`uvx`) | `data/sources/epic.json` | `EPIC_LEGENDARY_ACCOUNTS_JSON` | Auto-rotated & written back |
| GOG | GOG Galaxy OAuth + `embed.gog.com` | `data/sources/gog.json` | `GOG_REFRESH_TOKEN` | Auto-rotated & written back |
| Amazon Games App | `imLinguin/nile` (`mise` prebuilt) | `data/sources/amazon-games.json` | `AMAZON_NILE_USER_JSON` | Auto-rotated & written back |
| Nintendo Switch playtime | `pynintendoparental` (`uvx`) | `data/sources/nintendo-switch.json` | `NINTENDO_PARENTAL_SESSION_TOKEN` | Long-lived session token |
| RetroAchievements | Official RetroAchievements Web API | `data/sources/retro.json` | `RETROACHIEVEMENTS_API_KEY`, `RETROACHIEVEMENTS_USERNAME` | Static |
| YouTube `@ChannelGWD` | YouTube Data API v3 (OAuth / `yutu`) | `data/sources/youtube-gwd.json` | `YOUTUBE_OAUTH_JSON` (or `YOUTUBE_API_KEY`) | Long-lived OAuth refresh token |
| Cover & title metadata | Steam `IStoreBrowseService` + SteamGridDB v2 | `data/metadata/games-meta.json` | `STEAMGRIDDB_API_KEY` (optional) | Static |
| Dumped console/retro games | Local archive import | `data/sources/local-archive.json` | None | On-demand |
| Switch eShop / EA / Ubisoft | Local browser / manual import | `data/sources/*.json` | Human logins in `bw` only | On-demand |

## Free-Game Claimer Reconciliation

When using a companion claimer such as [`feldorn/free-games-claimer`](https://github.com/feldorn/free-games-claimer) (claiming Epic, GOG, Prime Gaming, and Steam), Prime Gaming claims deliver to downstream storefronts (Amazon Games App, GOG, Epic, Legacy Games, Xbox/Microsoft Store, EA, Ubisoft). Run:

```sh
bun run cli audit-claims
```

to cross-check Prime/Luna claim records against actual synced delivery-store snapshots and spot missing connectors or unredeemed codes.

## BWS & GitHub Actions Setup

Follow `thedavidweng/home` (`docs/agents/environment.md`):

1. Store runtime secrets in Bitwarden Secrets Manager (`bws`) or GitHub Actions Repository Secrets.
2. For automatic OAuth refresh token write-back in CI, provide `PLAYLOG_GH_SECRETS_TOKEN` (a repo-scoped Fine-Grained PAT with `Secrets: Read and write` on this repo only) or a dedicated `bws` machine account with write scope on the `Games` project only.
3. Keep human website passwords strictly in the Bitwarden vault (`bw`). Automation never reads `bw`.

## One-Time Token Bootstrap Commands

- **Steam Family** (`STEAM_FAMILY_REFRESH_TOKEN`):
  ```sh
  bun run cli auth steam-family --bw-item "<Steam-Item-ID>"
  ```
- **GOG** (`GOG_REFRESH_TOKEN`):
  ```sh
  bun run cli auth gog
  bun run cli auth gog <CODE>
  ```
- **Epic Games** (`EPIC_LEGENDARY_ACCOUNTS_JSON`):
  Authenticate each account with `LEGENDARY_CONFIG_PATH=/tmp/epic-1 uvx --from legendary-gl legendary auth`, then combine each `user.json` into `{"Account-A": {...}}` and remove `/tmp/epic-*`.
- **Amazon Games** (`AMAZON_NILE_USER_JSON`):
  Run `NILE_CONFIG_PATH=/tmp/nile mise x 'github:imLinguin/nile[bin=nile]@1.2.0' -- nile auth`, store `/tmp/nile/user.json`, and remove `/tmp/nile`.
- **PlayStation** (`PSN_AUTH_JSON`):
  Sign in at `playstation.com`, open `https://ca.account.sony.com/api/v1/ssocookie`, and save `{"npsso":"<64-char-token>"}` as `PSN_AUTH_JSON` (first sync automatically exchanges it for a refresh token).
- **YouTube OAuth** (`YOUTUBE_OAUTH_JSON`):
  Authenticate with `yutu` (`~/.config/yutu/client_secret.json` + token JSON) and store `{"client_id":...,"client_secret":...,"refresh_token":...}` as `YOUTUBE_OAUTH_JSON` so unlisted videos sync in CI.
- **Nintendo Switch playtime** (`NINTENDO_PARENTAL_SESSION_TOKEN`), **RetroAchievements**, **SteamGridDB**, **Xbox** (`OPENXBL_API_KEY`): see detailed runbooks below.

## Detailed Runbooks

- [Steam (API + Family Sharing + Public Profile)](steam.md)
- [Xbox (OpenXBL + Public Profile)](xbox.md)
- [YouTube @ChannelGWD](youtube.md)
- [Local CLI & Browser Fallback Imports (Switch eShop / EA / Ubisoft)](local-browser.md)
