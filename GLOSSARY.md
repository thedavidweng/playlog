# Glossary

| Term | Meaning |
| --- | --- |
| **Canonical Game** | A deduplicated title identified by a stable `slug`, combining all platform copies, curated status, metadata, and `@ChannelGWD` recordings. |
| **Platform** | A concrete storefront or hardware target (`steam`, `epic`, `gog`, `xbox`, `playstation`, `nintendo-switch`, `psp`, `ps1`, `ps2`, `ps3`, `ps4`, `ps5`, `n64`, `wii`, `wii-u`, `amazon-games`, `amazon-luna`, `ea`, `ubisoft`, `meta-quest`, `ios`, `other`). Umbrella labels like `retro` are not used. |
| **Copy** | One platform and account holding of a Canonical Game, either synced into a Source Snapshot or declared under `manualCopies` in the Curated Overlay. |
| **Ownership** | How a Copy is held: `owned`, `physical`, `game_key_card`, `dumped`, `free_claim`, `family_shared`, `subscription`, or `recorded_only`. |
| **Copy Override** | A curated rule (`copyOverrides`) that updates a synced Copy's ownership or note (for example, marking a played Nintendo Switch cartridge as `physical`) without creating a duplicate Copy. |
| **Core Library** | Default high-signal slice: games held as `owned`, `physical`, `game_key_card`, or `dumped`, marked `playing` or `completed`, with non-zero playtime, or with `@ChannelGWD` recordings. |
| **Stage** | The progress group shown on the site. A curated status wins; otherwise `playing` means active in the last 30 days, `unfinished` means started earlier, and `unplayed` means no activity on record. Curated tags `endless` and `utility` keep games without an ending and software out of `unfinished`. |
| **Source Snapshot** | A deterministic machine-owned file representing one platform or archive source, overwritten by its connector and never hand-edited. |
| **Curated Overlay** | Human- and agent-owned YAML state (status, ratings, reviews, physical copies, copy overrides, alias rules, and diary entries) that connectors never overwrite. |
| **Recording** | A public or unlisted video or livestream indexed from YouTube `@ChannelGWD` and linked to a Canonical Game. |
| **Sync Mode** | How a Source Snapshot is refreshed: `ci` (scheduled GitHub Actions), `local-cli` (local residential-IP or archive CLI), or `local-browser` (interactive browser session). |
