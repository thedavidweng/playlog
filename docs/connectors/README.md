# Connector Runbooks

Most platforms run unattended in GitHub Actions (`ubuntu-slim`) via [sync.yml](../../.github/workflows/sync.yml) using mature upstream CLIs, SDKs, and official APIs. Rotated OAuth tokens are written back automatically to Bitwarden Secrets Manager (`bws`) and GitHub Actions Repository Secrets.

## Connector Matrix

| Source | Sync Mode | Upstream Engine | File | Secret Key(s) | Token Rotation |
| --- | --- | --- | --- | --- | --- |
| Steam owned & recent | `ci` | Official Steam Web API + public profile | `data/sources/steam.json` | `STEAM_API_KEY`, `STEAM_ACCOUNT_MAP_JSON` | Static |
| Steam Family Sharing | `ci` | `steam-session` (`IFamilyGroupsService`) | `data/sources/steam.json` (`family_shared`) | `STEAM_FAMILY_REFRESH_TOKEN` | Auto-renewed & written back |
| Xbox Game Pass (live) | `ci` | Microsoft Game Pass Catalog API | `data/sources/xbox-gamepass.json` | None (public API) | None |
| Xbox play history | `ci` | OpenXBL (`xbl.io`) title history + per-title `MinutesPlayed`, including Game Pass (only new sessions, at most 120 requests per run) | `data/sources/xbox.json` | `OPENXBL_API_KEY` | Static |
| PlayStation (PSN) | `ci` | `psn-api` (`getUserPlayedGames`) | `data/sources/playstation.json` | `PSN_AUTH_JSON` | Auto-rotated (~60d NPSSO re-seed) |
| Epic Games Store | `ci` | `legendary-gl` (`uvx`, 60s request timeout) + launcher playtime endpoint | `data/sources/epic.json` | `EPIC_LEGENDARY_ACCOUNTS_JSON` | Auto-rotated & written back |
| GOG | `ci` | GOG Galaxy OAuth + `embed.gog.com` + `gameplay.gog.com` sessions | `data/sources/gog.json` | `GOG_REFRESH_TOKEN` | Auto-rotated & written back |
| Amazon Games App | `ci` | `imLinguin/nile` (`mise` prebuilt) | `data/sources/amazon-games.json` | `AMAZON_NILE_USER_JSON` | Auto-rotated & written back |
| Amazon Luna (live) | `ci` | Luna Standard catalog + the account's Recently played dates (no playtime) | `data/sources/amazon-luna.json` | `AMAZON_NILE_USER_JSON` (play dates only; the catalog is public) | Shared with Amazon Games |
| Nintendo Switch | `ci` | Nintendo OAuth `session_token` + Savanna Virtual Game Cards + `znej` Play Activity | `data/sources/nintendo-switch.json` | `NINTENDO_ACCOUNTS_JSON` | 2-year non-rotating `session_token` |
| Ubisoft Connect | `ci` | Ubisoft Services GraphQL (`AllGames`) + per-game `statscard` playtime | `data/sources/ubisoft.json` | `UBISOFT_AUTH_JSON` | Auto-rotated & written back |
| RetroAchievements | `ci` | Official RetroAchievements Web API | `data/sources/retro.json` | `RETROACHIEVEMENTS_API_KEY`, `RETROACHIEVEMENTS_USERNAME` | Static |
| YouTube `@ChannelGWD` | `ci` | YouTube Data API v3 (OAuth / `yutu`) | `data/sources/youtube-gwd.json` | `YOUTUBE_OAUTH_JSON` (or `YOUTUBE_API_KEY`) | Long-lived OAuth refresh token |
| Cover & title metadata | `ci` | Steam `IStoreBrowseService` + SteamGridDB v2 + Libretro Thumbnails | `data/metadata/games-meta.json` | `STEAMGRIDDB_API_KEY` (optional) | Static |
| Database links | `ci` | Wikidata Query Service | `data/metadata/games-meta.json` (`links`) | None (public API) | None |
| Linux support | `ci` | ProtonDB summaries (weekly per game) + Steam `IStoreBrowseService` Deck rating | `data/metadata/games-meta.json` (`linux`) | None (public API) | None |
| Completion times | `ci` | IGDB `game_time_to_beats` (3+ submissions) | `data/metadata/games-meta.json` (`timeToBeat`) | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` (skipped when unset) | Static |
| Apple Game Center & Switch playtime | `local-cli` | Exophase public JSON API (`uvx --with curl_cffi`) | `data/sources/ios.json` (+ enriches `nintendo-switch.json`) | `EXOPHASE_PLAYER_ID` (in `bws` only; Cloudflare blocks Azure CI IPs) | Static public ID |
| EA App | `ci` | EA Juno GraphQL (`ownedGameProducts` + `recentGames`) | `data/sources/ea.json` | `EA_AUTH_COOKIES_JSON` | Auto-rotated & written back (60 days) |
| Meta Quest / Rift (optional) | `local-browser` | Oculus GraphQL (`graph.oculus.com/graphql`) | `data/sources/meta-quest.json` | `META_OCULUS_TOKEN` (optional) | Browser session |
| Dumped console archives | `local-cli` | Local archive import (`psp`, `ps1`–`ps5`, `n64`, `wii`, `wii-u`, `ios`) | `data/sources/local-archive.json` | None | On-demand |

## Platforms Without Playtime

Epic, GOG, Xbox, and Ubisoft only report time played through their own launcher or console. Amazon Games, Amazon Luna, Apple, Meta Quest, and dumped console games have no playtime source here. For those, the site shows the total length of the linked `@ChannelGWD` recordings, labelled as recorded time. A game that was played but has neither shows "No data", never zero hours.

## Free-Game Claimer Reconciliation

When using a companion claimer such as [`feldorn/free-games-claimer`](https://github.com/feldorn/free-games-claimer) (claiming Epic, GOG, Prime Gaming, and Steam), Prime Gaming claims deliver to downstream storefronts (Amazon Games App, GOG, Epic, Legacy Games, Xbox/Microsoft Store, EA, Ubisoft). Run:

```sh
bun run cli audit-claims
```

to cross-check claim records against synced delivery-store snapshots and spot missing connectors or unredeemed codes.

## BWS & GitHub Actions Setup

Follow `thedavidweng/home` (`docs/agents/environment.md`):

1. Store runtime secrets in Bitwarden Secrets Manager (`bws`) and GitHub Actions Repository Secrets.
2. For automatic OAuth refresh token write-back in CI, provide `PLAYLOG_GH_SECRETS_TOKEN` (a repo-scoped Fine-Grained PAT with `Secrets: Read and write` on this repo only) or a dedicated `bws` machine account with write scope on the target project. Secrets kept only in Actions (EA, Ubisoft) need `PLAYLOG_GH_SECRETS_TOKEN`; without it their renewed logins are lost.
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
  Authenticate each account with `LEGENDARY_CONFIG_PATH=/tmp/epic-1 uvx --from legendary-gl legendary auth`, combine each `user.json` into `{"Account-A": {...}, "Account-B": {...}}`, and remove `/tmp/epic-*`.
- **Amazon Games** (`AMAZON_NILE_USER_JSON`):
  Run `NILE_CONFIG_PATH=/tmp/nile mise x 'github:imLinguin/nile[bin=nile]@1.2.0' -- nile auth`, store `/tmp/nile/user.json`, and remove `/tmp/nile`.
- **PlayStation** (`PSN_AUTH_JSON`):
  Sign in at `playstation.com`, open `https://ca.account.sony.com/api/v1/ssocookie`, and save `{"npsso":"<64-char-token>"}` as `PSN_AUTH_JSON` (first sync exchanges it for a refresh token).
- **Nintendo Switch** (`NINTENDO_ACCOUNTS_JSON`):
  Run the Nintendo Account OAuth PKCE flow (`client_id=5c38e31cd085304b`, scope `openid user user.mii user.email user.links[].id`) per regional account to obtain a 2-year non-rotating `session_token`, and store `{"Switch-<REGION>": {"sessionToken": "..."}}`.
- **EA App** (`EA_AUTH_COOKIES_JSON`):
  Sign in at `ea.com` with **Remember me** checked, read the `remid`, `sid` and `_nx_mpcid` (device ID) cookies of `accounts.ea.com`, and store `{"remid":"...","sid":"...","_nx_mpcid":"..."}` as the Actions secret only. `ego-browser` needs `ego://flags/#allow-ego-node-cdp-cookie-reads` enabled for this. EA replaces `remid` when it is used without a live `sid`, and the old one stops working, so never use the stored value outside CI.
- **Ubisoft Connect** (`UBISOFT_AUTH_JSON`):
  Sign in with **Remember me** in `ego-browser`, then read `localStorage` on `connect.ubisoft.com/login?appId=<UBISOFT_APP_ID>`: `rememberMeTicket` from `PRODrememberMe`, and `ticket`, `sessionId`, `userId` from `PRODloginData`. Store them as the `UBISOFT_AUTH_JSON` Actions secret only. A remember-me ticket lasts 14 days and works once; each sync swaps it for a new one, so a second copy elsewhere would break CI.
- **YouTube OAuth** (`YOUTUBE_OAUTH_JSON`):
  Authenticate with `yutu` and store `{"client_id":...,"client_secret":...,"refresh_token":...}` as `YOUTUBE_OAUTH_JSON` so unlisted videos sync in CI.
- **Exophase (`EXOPHASE_PLAYER_ID`)**:
  Link Apple Game Center (and your primary Nintendo Friend Code if desired) on `exophase.com/account/`, read the numeric `window.playerProfileId` on your profile page, and store it in `bws` as `PLAYLOG_EXOPHASE_PLAYER_ID`.

## Detailed Runbooks

- [Steam (API + Family Sharing + Public Profile)](steam.md)
- [Xbox (OpenXBL + Public Profile)](xbox.md)
- [YouTube @ChannelGWD](youtube.md)
- [Local CLI & Browser Connectors (Exophase / Archives)](local-browser.md)
