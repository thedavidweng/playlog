# ADR 0001: File-First Personal Game Catalog and Connector Architecture

- Status: Accepted
- Date: 2026-12-31

## Context

Tracking owned games across 8+ storefronts (Steam, Epic, GOG, Nintendo Switch, Xbox, PlayStation, Amazon Luna, EA, Ubisoft) in Notion caused schema collapse: platform IDs, playtime hours, prices, and sync provenance were packed into unstructured notes, cross-platform duplicates could not be merged, and refreshing data required ad-hoc local scripts with no durable history or CI automation.

## Decision

1. **Git as source of truth with strict layer separation**:
   - `data/sources/*.json`: machine-owned snapshots, sorted deterministically for clean diffs.
   - `data/curated/*.yaml`: human/agent-owned state (status, ratings, reviews, physical copies, alias rules, diary entries). Connectors never modify `curated/`.
   - `data/metadata/games-meta.json`: incremental cover-art cache so CI never re-fetches known games.
   - `public/data/catalog.json`: derived artifact built at deploy/dev time and gitignored.
2. **Unified TypeScript + Bun + Vite toolchain**: one runtime for sync CLIs, schema/PII validation, tests, and the static GitHub Pages frontend.
3. **Three-tier connector taxonomy** (`docs/connectors/README.md`):
   - Tier A (CI scheduled via `bws`): Steam Web API, YouTube `@ChannelGWD`, metadata cache.
   - Tier B (Local CLI): Epic (`legendary`), GOG, Steam Family Sharing.
   - Tier C (Local browser via `ego-browser` + `bw` vault logins): Nintendo Switch regional accounts, Amazon Luna, EA, Ubisoft, PlayStation.
4. **Least-privilege secrets via `bws`**: GitHub Actions receives a single read-only `BWS_ACCESS_TOKEN` scoped to a dedicated `Games` project in Bitwarden Secrets Manager. Human credentials stay exclusively in the Bitwarden vault (`bw`).
5. **Enforced public privacy gate**: `mise run validate-data` blocks emails, order IDs, family-share friends' handles, and local paths before push or merge.

## Consequences

- Future Notion migrations (books, links, lyrics, groceries) can reuse this exact `sources/` + `curated/` + `docs/connectors/` + static dashboard layout without building an over-abstracted generic framework.
- Adding a new game platform only requires adding one JSON file in `data/sources/` and one runbook in `docs/connectors/`.
