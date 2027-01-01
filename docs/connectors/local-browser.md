# Local CLI & Browser Connectors (`local-cli` / `local-browser`)

Platforms whose endpoints block datacenter CI IPs or require an interactive browser session run locally and write deterministic snapshots into `data/sources/`.

## Exophase (`local-cli`: Apple Game Center + Primary Switch Playtime)

`src/sources/exophase.ts` queries the public Exophase JSON API (`api.exophase.com/public/player/<playerProfileId>/games`) via `uvx --with curl_cffi` with no Exophase login or cookies required.

Why `local-cli` instead of GitHub Actions CI:
- Cloudflare returns HTTP `403` to GitHub-hosted Azure datacenter IPs on `api.exophase.com`, whereas a local residential IP succeeds in ~1.5 seconds.

What it syncs:
1. **Apple Game Center (`environment=apple`) -> `data/sources/exophase.json`**:
   - Syncs iOS and Apple Arcade games, achievement progress (`earned/total` and completion %), last-played dates, and cover art.
   - Apple Game Center and the Apple Games app do not track cumulative playtime, so `playtimeMinutes` is omitted for iOS copies.
2. **Primary Nintendo Switch profile (`environment=nintendo`) -> enriches `data/sources/nintendo-switch.json`**:
   - Merges Switch and Switch 2 playtime for the linked primary Friend Code (Exophase covers one Friend Code's 20 most recently played games; full multi-region digital libraries remain handled in CI by `src/sources/nintendo-switch.ts`).

One-time Exophase Apple Game Center setup:
1. On iOS/macOS, set **Settings -> Game Center -> Activity Sharing / Profile Privacy** to **Everyone**.
2. Post a score in **Crossy Road** (or **Apple Knight**), read your **Global** leaderboard rank (without commas), and enter `<GameCenterNickname>,<GlobalRank>` under `exophase.com/account/` -> **Service Details -> Apple** -> **Save Changes**.
3. Copy the numeric `window.playerProfileId` from your Exophase profile page into `bws` as `PLAYLOG_EXOPHASE_PLAYER_ID`.

There is no schedule for this. Run it from a home network when iOS play dates, achievements or the primary Switch profile need an update:

```sh
git pull --ff-only
EXOPHASE_PLAYER_ID="$(bws secret list | jq -r '.[] | select(.key == "PLAYLOG_EXOPHASE_PLAYER_ID").value')" bun run cli sync exophase
mise run validate-data
git add data && git commit -m "chore(data): sync iOS and Switch play history" && git push
```

`bws` needs `BWS_ACCESS_TOKEN` in the environment. The push publishes the site.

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
