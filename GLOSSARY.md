# Glossary

| Term | Meaning |
| --- | --- |
| **Canonical Game** | A deduplicated title identified by a stable `slug`, combining all platform copies, curated status, metadata, and `@ChannelGWD` recordings. |
| **Copy** | One platform/account entry in `data/sources/<platform>.json` (or `manualCopies` in `data/curated/games.yaml`). |
| **Ownership** | How a copy is held: `owned`, `physical`, `game_key_card`, `free_claim`, `family_shared`, `subscription`, or `recorded_only`. |
| **Core Library** | Default high-signal slice: games that are `owned`/`physical`/`game_key_card`, marked `playing`/`completed`, have non-zero playtime, or have `@ChannelGWD` recordings. |
| **Source Snapshot** | A machine-owned file under `data/sources/` overwritten by a connector. Never hand-edited. |
| **Curated Overlay** | Human/agent-owned YAML files under `data/curated/` (`games.yaml`, `aliases.yaml`, `diary.yaml`) that connectors never overwrite. |
| **Recording** | A video or livestream indexed from YouTube `@ChannelGWD` (`UCWbqCQfRhgs9BGisiivpLsw`) and linked to a Canonical Game. |
| **Tier A / B / C Connector** | Sync classification: Tier A runs unattended in CI via `bws`; Tier B runs via local CLI; Tier C uses an interactive browser session (`ego-browser` + `bw`) piped into `playlog import`. |
