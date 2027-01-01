# Steam Connector

## Owned Games & Playtime (CI Automated)

Uses `IPlayerService/GetOwnedGames/v1/` and public profile recent-game fallback for each account in `STEAM_ACCOUNT_MAP_JSON`.

Required `bws` / GitHub Actions keys:
- `STEAM_API_KEY`
- `STEAM_ACCOUNT_MAP_JSON` (example: `{"Account-A":"7656119...","Account-B":"7656119..."}`)

Run locally with `bws` (`BWS_ACCESS_TOKEN` exported per `docs/agents/environment.md`):

```sh
bws run -- bun run cli sync steam
```

Behavior:
- Updates owned copies, `playtimeMinutes`, and `lastPlayedAt`.
- Preserves existing `family_shared` entries, `acquiredAt`, and `price` fields.
- Each Steam account must have **Game details: Public** in Steam Privacy Settings for `GetOwnedGames` to return results.

## Steam Family Sharing (CI Automated)

Steam's public Web API does not expose Steam Family shared libraries, so `src/sources/steam-family.ts` queries `IFamilyGroupsService` using [`DoctorMcKay/node-steam-session`](https://github.com/DoctorMcKay/node-steam-session).

Required `bws` / GitHub Actions key:
- `STEAM_FAMILY_REFRESH_TOKEN`

Optional repository variable:
- `STEAM_FAMILY_ACCOUNT`: the label for shared copies, matching one in `STEAM_ACCOUNT_MAP_JSON` (default `Steam-Main`)

One-time login. With a Bitwarden item ID it reads the name, password and Steam Guard code with `bw`; without one it asks for them:

```sh
bun run cli auth steam-family "<Bitwarden item ID>"
```

Run sync locally:

```sh
bws run -- bun run cli sync steam-family
```

Behavior:
- Refreshes shared copies tagged `ownership: "family_shared"` inside `data/sources/steam.json`.
- Strips all family members' Steam IDs and handles before writing to Git.
- Persists rotated refresh tokens automatically when write-back is configured.
