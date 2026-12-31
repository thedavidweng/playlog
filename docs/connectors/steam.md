# Steam Connector

## Tier A: Owned Games & Playtime (CI Automated)

Uses `IPlayerService/GetOwnedGames/v1/` for each account in `STEAM_ACCOUNT_MAP_JSON`.

Required `bws` keys (project `Games`):
- `STEAM_API_KEY`
- `STEAM_ACCOUNT_MAP_JSON` (example: `{"Steam-CN":"7656119...","Steam-US":"7656119...","Steam-AR":"7656119...","Steam-TR":"7656119..."}`)

Run locally with `bws`:

```sh
BWS_ACCESS_TOKEN="$(cat ~/.config/bws/agents-access-token)" \
  bws run -- bun run cli sync steam
```

Behavior:
- Updates owned copies, `playtimeMinutes`, and `lastPlayedAt`.
- Preserves existing `family_shared` entries, `acquiredAt`, and `price` fields.
- Each Steam account must have **Game details: Public** in Steam Privacy Settings for `GetOwnedGames` to return results.

## Tier B: Steam Family Sharing (Local Refresh)

Steam's public Web API does not expose Steam Family shared libraries.

1. Open Steam Family library view in `ego-browser` (signed in with `bw` credentials + `steamguard -u <account> code`).
2. Export a JSON array of shared titles (omit friends' handles and family group names):
   ```json
   [
     { "title": "Nioh 3", "appid": 3681010, "account": "Steam-CN" }
   ]
   ```
3. Import and verify:
   ```sh
   bun run cli import steam-family .scratch/steam-family.json --account Steam-CN --mode local-browser
   mise run validate-data
   rm .scratch/steam-family.json
   ```
