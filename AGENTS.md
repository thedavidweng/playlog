# playlog

File-first personal game library, playtime tracker, and [@ChannelGWD](https://www.youtube.com/@ChannelGWD) recording archive published as a static site on GitHub Pages.

- Standards baseline: `thedavidweng/home` (`docs/standards.md`, `docs/design.md`).
- Domain vocabulary: [GLOSSARY.md](GLOSSARY.md).
- Architecture decisions: [docs/adr/0001-file-first-game-catalog.md](docs/adr/0001-file-first-game-catalog.md).
- Connector runbooks: [docs/connectors/README.md](docs/connectors/README.md).
- Local adapters: [domain](docs/agents/domain.md), [issue tracker](docs/agents/issue-tracker.md), [triage labels](docs/agents/triage-labels.md).

## Data Ownership Rules

1. Never hand-edit `data/sources/*.json`. Connectors overwrite them deterministically.
2. Put human/agent edits only in `data/curated/` (`games.yaml`, `aliases.yaml`, `diary.yaml`).
3. Public privacy boundary: readable account names and purchase prices are allowed; emails, order IDs, family-sharing friends' handles, and local paths are blocked by `mise run validate-data`.
4. Secrets belong only in Bitwarden Secrets Manager (`bws`); human logins stay in the Bitwarden vault (`bw`) for interactive browser sync via `ego-browser`.

## Commands

```sh
mise run gate           # lint, format, data/PII validation, tests, build, workflow lint, conventions
mise run validate-data  # schema + PII check on data/
bun run build:data      # compile public/data/catalog.json from data/
bun run cli unmatched   # list @ChannelGWD videos not mapped to a game
```
