# ADR 0001: File-First Personal Game Catalog and Connector Architecture

- Status: Accepted
- Date: 2026-12-31

## Context

Tracking owned games across 10+ storefronts and console platforms (Steam, Epic, GOG, Nintendo Switch, Xbox, PlayStation, Amazon Games, Amazon Luna, EA, Ubisoft, Meta Quest, iOS, and dumped console archives) in Notion caused schema collapse. Platform IDs, playtime hours, prices, and sync provenance piled up inside unstructured notes, cross-platform duplicates could not be merged, and refreshing data required ad-hoc scripts with no durable history or CI automation.

## Decision

1. **Git as source of truth with strict layer separation**:
   - `data/sources/*.json`: machine-owned snapshots, sorted deterministically for clean diffs.
   - `data/curated/*.yaml`: human- and agent-owned state (status, ratings, reviews, physical copies, `copyOverrides`, alias rules, diary entries). Connectors never modify `curated/`.
   - `data/metadata/games-meta.json`: incremental cover-art and localization cache so CI never re-fetches known games.
   - `public/data/catalog.json`: derived artifact built at deploy or dev time and gitignored.
2. **Concrete hardware platforms only**:
   - Every game targets its concrete platform (`psp`, `ps1`–`ps5`, `n64`, `wii`, `wii-u`, `nintendo-switch`, `meta-quest`, `ios`, and PC storefronts) instead of umbrella buckets like `retro`.
3. **Unified TypeScript + Bun + Vite toolchain**:
   - One runtime handles sync CLIs, schema and PII validation, tests, and the static GitHub Pages frontend, delegating to mature upstream CLIs (`legendary-gl`, `nile`, `curl_cffi`) via `mise` and `uvx` only where upstream owns the protocol.
4. **Three explicit sync modes** (`docs/connectors/README.md`):
   - `ci` (scheduled GitHub Actions): Steam (owned + Family Sharing), Xbox (OpenXBL + Game Pass), PlayStation (PSN), Epic, GOG, Amazon Games, Amazon Luna, Nintendo Switch (OAuth Virtual Game Cards + Play Activity), Ubisoft, EA App, RetroAchievements, YouTube, and cover/title metadata.
   - `local-cli` (on-demand local CLI): Exophase public JSON sync for Apple Game Center (`exophase.json`) and primary Switch playtime enrichment (Cloudflare blocks Azure datacenter CI IPs), plus local console dump archives (`local-archive.json`).
   - `local-browser` (interactive browser session via `ego-browser` + Bitwarden vault): Meta Quest and any fallback manual import.
5. **Least-privilege secrets via `bws`**:
   - Runtime machine secrets stay in Bitwarden Secrets Manager (`bws`) and GitHub Actions Repository Secrets. Human website passwords stay exclusively in the Bitwarden vault (`bw`).
6. **Enforced public privacy gate**:
   - `mise run validate-data` and `scripts/check-conventions.sh` block emails, order IDs, family-share friends' handles, and machine-specific paths before push or merge.
7. **Composable configuration**:
   - `playlog.yaml` lists the enabled sources, metadata steps and extras. Each name is one module, loaded by file name without a registry. Turning a line off stops its sync and hides its data, and no other module depends on it.

## Consequences

- Every `data/sources/*.json` file is backed by a repeatable API, CLI, or browser capture with zero Notion migration snapshots left in the catalog.
- Adding a new storefront or console platform requires one module in `src/sources/`, one line in `playlog.yaml`, and one runbook entry under `docs/connectors/`.
