# Local CLI & Browser Connectors (`local-cli` / `local-browser`)

Platforms whose endpoints block datacenter CI IPs or require an interactive browser session run locally and write deterministic snapshots into `data/sources/`.

## Exophase (`local-cli`: Apple Game Center + Primary Switch Playtime)

`src/cli/sync-exophase.ts` queries the public Exophase JSON API (`api.exophase.com/public/player/<playerProfileId>/games`) via `uvx --with curl_cffi` with no Exophase login or cookies required.

Why `local-cli` instead of GitHub Actions CI:
- Cloudflare returns HTTP `403` to GitHub-hosted Azure datacenter IPs on `api.exophase.com`, whereas a local residential IP succeeds in ~1.5 seconds.

What it syncs:
1. **Apple Game Center (`environment=apple`) -> `data/sources/ios.json`**:
   - Syncs iOS and Apple Arcade games, achievement progress (`earned/total` and completion %), last-played dates, and cover art.
   - Apple Game Center and the Apple Games app do not track cumulative playtime, so `playtimeMinutes` is omitted for iOS copies.
2. **Primary Nintendo Switch profile (`environment=nintendo`) -> enriches `data/sources/nintendo-switch.json`**:
   - Merges Switch and Switch 2 playtime for the linked primary Friend Code (Exophase covers one Friend Code's 20 most recently played games; full multi-region digital libraries remain handled in CI by `src/cli/sync-switch.ts`).

One-time Exophase Apple Game Center setup:
1. On iOS/macOS, set **Settings -> Game Center -> Activity Sharing / Profile Privacy** to **Everyone**.
2. Post a score in **Crossy Road** (or **Apple Knight**), read your **Global** leaderboard rank (without commas), and enter `<GameCenterNickname>,<GlobalRank>` under `exophase.com/account/` -> **Service Details -> Apple** -> **Save Changes**.
3. Copy the numeric `window.playerProfileId` from your Exophase profile page into `bws` as `PLAYLOG_EXOPHASE_PLAYER_ID`.

Refresh locally:

```sh
EXOPHASE_PLAYER_ID="<player-id>" bun run cli sync exophase
mise run validate-data
```

## EA App (`local-browser`)

`src/cli/sync-ea.ts` queries EA Juno GraphQL (`service-aggregation-layer.juno.ea.com/graphql`) for `ownedGameProducts` and `recentGames` playtime into `data/sources/ea.json`.

- If `EA_AUTH_COOKIES_JSON` is exported, run `bun run cli sync ea` directly.
- Otherwise sign in at `ea.com` in `ego-browser`, query Juno GraphQL from the active browser session, and import or write `data/sources/ea.json`.

## Generic Manual / Archive Importer (`local-cli` / `local-browser`)

For dumped console libraries (`psp`, `ps1`–`ps5`, `n64`, `wii`, `wii-u`, `ios`) or any one-off local capture, normalize through the single importer:

```sh
bun run cli import <platform> <input.json> --account <AccountLabel> [--ownership owned|free_claim|subscription|physical|game_key_card|dumped] [--mode local-cli|local-browser]
mise run validate-data
```

Passing `--account` replaces only that account's rows in `data/sources/<platform>.json`, leaving other accounts on the same platform untouched.

### Input JSON Contract

Provide either a JSON array or `{ "items": [...] }`:

```json
[
  {
    "title": "Hades",
    "externalId": "optional-store-id",
    "ownership": "owned",
    "playtimeMinutes": 420,
    "acquiredAt": "2026-12-19",
    "price": "US$9.99"
  }
]
```

Never include emails, order numbers, or third-party usernames. Remove temporary files in `.scratch/` after `mise run validate-data` passes.
