# Local CLI & Browser Connectors (Tier B / C)

Platforms without stable public APIs are refreshed locally and normalized through the single importer:

```sh
bun run cli import <platform> <input.json> --account <AccountLabel> [--ownership owned|free_claim|subscription|physical|game_key_card] [--mode local-cli|local-browser]
mise run validate-data
```

Passing `--account` replaces only that account's rows in `data/sources/<platform>.json`, leaving other accounts on the same platform untouched.

## Input JSON Contract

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

Never include emails, order numbers, or third-party usernames. `mise run validate-data` fails if any PII pattern appears.

## Platform Notes

- **Epic Games Store (`epic`)**: use `legendary list --json` per account (`David-Main`, `MarcusPierce`) and pass directly to `bun run cli import epic <dump.json> --account <name> --ownership free_claim --mode local-cli`.
- **GOG (`gog`)**: sign in via `ego-browser`, save JSON from `https://www.gog.com/user/data/games` (or library page extraction), then import with `--account David-Main`.
- **Nintendo Switch (`nintendo-switch`)**: sign in to each regional Nintendo Account (`Switch-JP`, `Switch-HK`, `Switch-US`, `Switch-BR`, `Switch-AR`) in `ego-browser`, extract Virtual Game Cards / purchase titles, and import per account with `--account Switch-<REGION>`. Add physical cartridges or Game-Key Cards under `manualCopies` in `data/curated/games.yaml`.
- **Xbox (`xbox`)**: sign in to Xbox Owned Games library in `ego-browser`, export titles, import with `--account David-Main`.
- **Amazon Luna (`amazon-luna`)**: sign in to Luna My Collection (`free_claim`) and Prime rotating library (`subscription`) in `ego-browser`, import with `--account Luna-Main`.
- **EA (`ea`) & Ubisoft (`ubisoft`)**: extract owned titles from store/app library (strip order numbers before import; prices are fine), import with `--account MarcusPierce` or `--account TheMarcusPierce`.
- **PlayStation (`playstation`)**: extract PSN library via `ego-browser` or manual entry in `data/curated/games.yaml`.

Always remove temporary exports in `.scratch/` after `mise run validate-data` passes.
