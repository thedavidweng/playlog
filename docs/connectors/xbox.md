# Xbox Connector

## Tier A: Recent Play History (CI Automated via OpenXBL)

Xbox Live does not expose an unauthenticated JSON API, and `play.xbox.com/user/<gamertag>` is client-side rendered. For unattended CI updates, use [OpenXBL](https://xbl.io/) (free tier: 150 requests/hour).

Required `bws` key (project `Games`):
- `OPENXBL_API_KEY`: OpenXBL API key linked to the Xbox account.

Run locally with `bws`:

```sh
BWS_ACCESS_TOKEN="$(cat ~/.config/bws/agents-access-token)" \
  bws run -- bun run cli sync xbox
```

Behavior:
- Updates `lastPlayedAt` and `externalId` (`titleId`) for matching titles already in `data/sources/xbox.json`.
- Adds newly played Game Pass / Xbox titles with `ownership: "subscription"`.
- Preserves existing `owned` copies and prices.

## Tier C: Local Browser Snapshot (`ego-browser`)

Without OpenXBL, open `https://play.xbox.com/user/<gamertag>` (for example `MP6421`) in `ego-browser` to read the public **Recently played** and **Achievements** sections, then import via `bun run cli import xbox`.
