# Xbox Connector

## Recent Play History (CI Automated via OpenXBL)

Xbox Live does not expose an unauthenticated JSON API, and `play.xbox.com/user/<gamertag>` is client-side rendered. For unattended CI updates, `src/sources/xbox.ts` uses [OpenXBL](https://xbl.io/) (free tier: 150 requests/hour).

Required `bws` / GitHub Actions key:
- `OPENXBL_API_KEY`: OpenXBL API key linked to the Xbox account.

Run locally with `bws` (`BWS_ACCESS_TOKEN` exported per `docs/agents/environment.md`):

```sh
bws run -- bun run cli sync xbox
```

Behavior:
- Updates `lastPlayedAt` and `externalId` (`titleId`) for matching titles already in `data/sources/xbox.json`.
- Adds newly played Game Pass / Xbox titles with `ownership: "subscription"`.
- Preserves existing `owned` copies and prices.

## Live Game Pass Catalog (CI Automated, Zero Auth)

`src/sources/xbox-gamepass.ts` fetches the active Game Pass PC and Console catalogs directly from Microsoft's public `catalog.gamepass.com` and `displaycatalog.mp.microsoft.com` endpoints, capturing official vertical poster URLs and Xbox Store links into `data/sources/xbox-gamepass.json`.

```sh
bun run cli sync xbox-gamepass
```

## Local Browser Fallback (`ego-browser`)

Without OpenXBL, open `https://play.xbox.com/user/<gamertag>` in `ego-browser` to read the public **Recently played** and **Achievements** sections, then import via `bun run cli import xbox`.
