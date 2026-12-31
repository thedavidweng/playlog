# Connector Runbooks

Every data source in `data/sources/` belongs to one of three tiers so both CI and local agents know how to refresh it without guessing.

## Connector Matrix

| Source | Tier | File | Auth Store | Refresh Command |
| --- | --- | --- | --- | --- |
| Steam owned & recent playtime | Tier A (CI daily) | `data/sources/steam.json` | `bws` (`Games`) or public profile | `bun run cli sync steam` |
| Xbox recent play history | Tier A (CI daily) | `data/sources/xbox.json` | `bws` (`Games`, `OPENXBL_API_KEY`) | `bun run cli sync xbox` |
| YouTube `@ChannelGWD` | Tier A (CI daily) | `data/sources/youtube-gwd.json` | `bws` (`Games`) | `bun run cli sync youtube` |
| Non-Steam cover metadata | Tier A (CI daily) | `data/metadata/games-meta.json` | Public Steam Store search | `bun run cli sync metadata` |
| Steam Family Sharing | Tier B (Local) | `data/sources/steam.json` (`family_shared`) | `bw` / `steamguard-cli` | `bun run cli import steam-family <file>` |
| Epic Games Store | Tier B (Local CLI) | `data/sources/epic.json` | `bw` + `legendary` | `bun run cli import epic <file> --account <name> --mode local-cli` |
| GOG | Tier B / C (Local) | `data/sources/gog.json` | `bw` + `ego-browser` | `bun run cli import gog <file> --account David-Main` |
| Nintendo Switch (5 regions) | Tier C (Local browser) | `data/sources/nintendo-switch.json` | `bw` + `ego-browser` | `bun run cli import nintendo-switch <file> --account Switch-<REGION>` |
| Xbox | Tier C (Local browser) | `data/sources/xbox.json` | `bw` + `ego-browser` | `bun run cli import xbox <file> --account David-Main` |
| Amazon Luna | Tier C (Local browser) | `data/sources/amazon-luna.json` | `bw` + `ego-browser` | `bun run cli import amazon-luna <file> --account Luna-Main` |
| EA / Ubisoft / PlayStation | Tier C (Local browser) | `data/sources/<platform>.json` | `bw` + `ego-browser` | `bun run cli import <platform> <file> --account <name>` |

## Secret Provisioning (`bws` vs `bw`)

Follow `thedavidweng/home` (`docs/agents/environment.md`):

- **`bws` (Secrets Manager)** holds all machine-consumed keys in a dedicated `Games` project, exposed to GitHub Actions through a single read-only machine account (`games-ci`):
  - `STEAM_API_KEY`: Steam Web API key (optional if only using public profile recent-played sync via `STEAM_PUBLIC_PROFILES_JSON`).
  - `STEAM_ACCOUNT_MAP_JSON`: JSON map from public account label to SteamID64, for example `{"Steam-CN":"7656119...","Steam-US":"7656119..."}`.
  - `OPENXBL_API_KEY`: OpenXBL API key for automated Xbox `titleHistory` (`lastPlayedAt`) sync.
  - `YOUTUBE_API_KEY`: read-only YouTube Data API v3 key restricted to YouTube Data API v3.
- **GitHub Repository Secrets / Variables**:
  - Secret `BWS_ACCESS_TOKEN`: token for the read-only `games-ci` machine account (scoped only to the `Games` project).
  - Variable `BWS_PROJECT_ID` (optional): BWS `Games` project UUID if the token can see more than one project.
- **`bw` (Bitwarden Vault)** holds human website logins used by `ego-browser`. Automation and CI never read `bw`.

## Runbooks

- [Steam (API + Public Profile + Family Sharing)](steam.md)
- [Xbox (OpenXBL + Public Profile)](xbox.md)
- [YouTube @ChannelGWD](youtube.md)
- [Local CLI & Browser Imports (Epic, GOG, Switch, Xbox, Luna, EA, Ubisoft, PS)](local-browser.md)
