# Connector Runbooks

All major platforms run unattended in GitHub Actions (`ubuntu-slim`) via [sync.yml](../../.github/workflows/sync.yml) using mature upstream CLIs and SDKs, with rotated OAuth tokens written back automatically to a dedicated Bitwarden Secrets Manager (`bws`) project (`Games`).

## Connector Matrix

| Source | Upstream Engine | File | BWS Key (`Games` project) | Token Rotation |
| --- | --- | --- | --- | --- |
| Steam owned & recent | Official Steam Web API + public profile | `data/sources/steam.json` | `STEAM_API_KEY`, `STEAM_ACCOUNT_MAP_JSON` | Static |
| Steam Family Sharing | `steam-session` (`IFamilyGroupsService`) | `data/sources/steam.json` (`family_shared`) | `STEAM_FAMILY_REFRESH_TOKEN` | Auto-renewed & written back to `bws` |
| Xbox recent play | OpenXBL (`xbl.io`) | `data/sources/xbox.json` | `OPENXBL_API_KEY` | Static |
| PlayStation (PSN) | `psn-api` (`getUserPlayedGames`) | `data/sources/playstation.json` | `PSN_AUTH_JSON` | Auto-rotated to `bws` (~60d NPSSO re-seed) |
| Epic Games Store | `legendary-gl` (`uvx`) | `data/sources/epic.json` | `EPIC_LEGENDARY_ACCOUNTS_JSON` | Auto-rotated & written back to `bws` |
| GOG | GOG Galaxy OAuth + `embed.gog.com` | `data/sources/gog.json` | `GOG_REFRESH_TOKEN` | Auto-rotated & written back to `bws` |
| Amazon Games | `imLinguin/nile` (`mise` prebuilt) | `data/sources/amazon-luna.json` | `AMAZON_NILE_USER_JSON` | Auto-rotated & written back to `bws` |
| Nintendo Switch playtime | `pynintendoparental` (`uvx`) | `data/sources/nintendo-switch.json` | `NINTENDO_PARENTAL_SESSION_TOKEN` | Long-lived session token |
| RetroAchievements | Official RetroAchievements Web API | `data/sources/retro.json` | `RETROACHIEVEMENTS_API_KEY`, `RETROACHIEVEMENTS_USERNAME` | Static |
| YouTube `@ChannelGWD` | Official YouTube Data API v3 | `data/sources/youtube-gwd.json` | `YOUTUBE_API_KEY` | Static |
| Non-Steam cover metadata | Steam Store + SteamGridDB v2 | `data/metadata/games-meta.json` | `STEAMGRIDDB_API_KEY` (optional) | Static |
| Switch 5-region eShop / EA / Ubisoft | Local browser / manual import | `data/sources/*.json` | Human logins in `bw` only | On-demand |

## BWS & GitHub Actions Setup

Follow `thedavidweng/home` (`docs/agents/environment.md`):

1. Create a dedicated BWS project named **`Games`** (isolated from `Personal` and `Recovery`).
2. Create a dedicated BWS machine account **`games-ci`** with **Can read, write** on **`Games` only** (write is required solely to persist rotated OAuth refresh tokens back to `Games`).
3. Store **`BWS_ACCESS_TOKEN`** as a GitHub Actions Repository Secret on `thedavidweng/playlog`, and optionally set Repository Variable **`BWS_PROJECT_ID`** to the `Games` project UUID.
4. Keep human website passwords strictly in the Bitwarden vault (`bw`). Automation never reads `bw`.

## One-Time Token Bootstrap Commands

Run each bootstrap once on your workstation and save the output into BWS project **`Games`**:

- **Steam Family** (`STEAM_FAMILY_REFRESH_TOKEN`):
  ```sh
  bun run cli auth steam-family
  ```
- **GOG** (`GOG_REFRESH_TOKEN`):
  ```sh
  bun run cli auth gog
  # After signing in, pass the ?code=... value:
  bun run cli auth gog <CODE>
  ```
- **Epic Games** (`EPIC_LEGENDARY_ACCOUNTS_JSON`):
  Authenticate each account with `LEGENDARY_CONFIG_PATH=/tmp/epic-1 uvx --from legendary-gl legendary auth`, then combine each `user.json` into `{"David-Main": {...}, "MarcusPierce": {...}}` and remove `/tmp/epic-*`.
- **Amazon Games** (`AMAZON_NILE_USER_JSON`):
  Run `NILE_CONFIG_PATH=/tmp/nile mise x 'github:imLinguin/nile[bin=nile]@1.2.0' -- nile auth`, store `/tmp/nile/user.json`, and remove `/tmp/nile`.
- **PlayStation** (`PSN_AUTH_JSON`):
  Sign in at `playstation.com`, open `https://ca.account.sony.com/api/v1/ssocookie`, and save `{"npsso":"<64-char-token>"}` as `PSN_AUTH_JSON` (first sync automatically exchanges it for a refresh token and updates `bws`).
- **Nintendo Switch playtime** (`NINTENDO_PARENTAL_SESSION_TOKEN`):
  Generate a Nintendo Account `session_token` via `uvx --with pynintendoparental python3` interactive login and save it to `NINTENDO_PARENTAL_SESSION_TOKEN`.
- **RetroAchievements** (`RETROACHIEVEMENTS_API_KEY`, `RETROACHIEVEMENTS_USERNAME`): copy your Web API Key from <https://retroachievements.org/settings> and store your public username alongside it.
- **SteamGridDB** (`STEAMGRIDDB_API_KEY`): copy your API key from <https://www.steamgriddb.com/profile/preferences/api> for 600×900 vertical covers on non-Steam titles.
- **Xbox** (`OPENXBL_API_KEY`): sign in at <https://xbl.io/> and copy the free API key.
- **Steam Web API** (`STEAM_API_KEY`, `STEAM_ACCOUNT_MAP_JSON`) & **YouTube** (`YOUTUBE_API_KEY`): see [steam.md](steam.md) and [youtube.md](youtube.md).

## Detailed Runbooks

- [Steam (API + Family Sharing + Public Profile)](steam.md)
- [Xbox (OpenXBL + Public Profile)](xbox.md)
- [YouTube @ChannelGWD](youtube.md)
- [Local CLI & Browser Fallback Imports (Switch eShop / EA / Ubisoft)](local-browser.md)
