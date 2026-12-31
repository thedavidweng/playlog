# playlog

File-first game library, playtime tracker, and gameplay recording archive linked to [YouTube @ChannelGWD](https://www.youtube.com/@ChannelGWD).

Live dashboard: <https://thedavidweng.github.io/playlog/>

## What It Replaces

Instead of maintaining a flat Notion table where platform IDs, playtime, and scrape notes pile up inside free-text cells, `playlog` stores structured snapshots in Git and compiles a static Letterboxd/Trakt-style dashboard on every push and scheduled sync:

- `data/sources/*.json` holds deterministic machine-synced snapshots per platform plus the `@ChannelGWD` video and playlist index.
- `data/curated/*.yaml` holds personal progress (`playing`, `completed`, ratings, reviews, physical cartridges, diary entries) and title/video alias rules. Connectors never overwrite this layer.
- `data/metadata/games-meta.json` caches cover art lookups for non-Steam titles.
- `web` (`index.html` + `src/web/`) builds a zero-framework static dashboard deployed to GitHub Pages.

## Privacy Boundary

This repository is public. Readable account labels (for example `Steam-CN`, `Switch-JP`, `David-Main`) and purchase prices are kept so duplicate purchases across accounts stay obvious. Emails, order numbers, family-sharing friends' handles, and local file paths are rejected automatically by `mise run validate-data`.

## Quick Start

```sh
mise trust && mise install
bun install
bun run dev
```

Run all local checks before pushing:

```sh
mise run gate
```

## Syncing Data

See [docs/connectors/README.md](docs/connectors/README.md) for the full connector matrix, `bws` secret keys, and per-platform refresh runbooks.

```sh
bun run cli sync steam
bun run cli sync youtube
bun run cli sync metadata
bun run cli import epic export.json --account David-Main --mode local-cli
bun run cli unmatched
```
