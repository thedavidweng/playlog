# playlog

File-first personal game library, playtime tracker, and YouTube recording archive published as a static site on GitHub Pages.

- Standards baseline: `thedavidweng/home` (`docs/standards.md`, `docs/design.md`).
- Domain vocabulary: [GLOSSARY.md](GLOSSARY.md).
- Architecture decisions: [docs/adr/0001-file-first-game-catalog.md](docs/adr/0001-file-first-game-catalog.md).
- Connector runbooks: [docs/connectors/README.md](docs/connectors/README.md).
- Local adapters: [domain](docs/agents/domain.md), [issue tracker](docs/agents/issue-tracker.md), [triage labels](docs/agents/triage-labels.md).

## Data Ownership Rules

1. Never hand-edit `data/sources/*.json`. Connectors overwrite them deterministically.
2. Put human/agent edits only in `data/curated/` (`games.yaml`, `aliases.yaml`, `diary.yaml`).
3. `playlog.yaml` turns platforms and features on. Each name is one file in `src/sources/`, `src/metadata/`, or `src/extras/`, and a source writes the data file of the same name. A module must not import another one; order them with `after`.
4. Keep names of games, channels, accounts, and repositories out of `src/` and `.github/` so forks work unchanged: title rules go in `data/curated/`, settings in repository variables or secrets.
5. Public privacy boundary: readable account names and purchase prices are allowed; emails, order IDs, family-sharing friends' handles, and local paths are blocked by `mise run validate-data`.
6. Secrets belong only in Bitwarden Secrets Manager (`bws`); human logins stay in the Bitwarden vault (`bw`) for interactive browser sync via `ego-browser`.

## Commands

```sh
mise run gate           # lint, format, data/PII validation, tests, build, workflow lint, conventions
mise run validate-data  # schema + PII check on data/
bun run build:data      # compile public/data/catalog.json from data/
bun run cli unmatched   # list videos not mapped to a game
```
