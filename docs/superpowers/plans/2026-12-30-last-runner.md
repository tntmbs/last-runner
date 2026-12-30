# Last Runner Implementation Plan

**Goal:** website and APK for the GPS chase in the spec.
**Architecture:** all rules in `supabase/schema.sql`; client polls `sync`; `dev/server.mjs` runs the same SQL locally.
**Spec:** docs/superpowers/specs/2026-12-30-last-runner-design.md

## Review Focus
- Hunter calls `sync` between pings: no runner coordinates in the response.
- Phone goes silent for several pings: the next sync catches up with one ping, not many.
- Two-player game with "last runner": must not end instantly.
- A non-host, outsider or signed-out caller uses host functions: refused.
- Hostile settings (negative, huge, text): clamped to safe values.

## Tasks
- [x] 1. `supabase/schema.sql` + `tests/rules.test.ts`: every rule in the spec, tested on real Postgres (PGlite)
- [x] 2. `dev/server.mjs`: local login and database for development
- [x] 3. `src/`: login, home, settings with map, lobby with QR, game map, results
- [x] 4. Play a full game with several simulated phones in a real browser
- [x] 5. Android project, signed APK, run on emulator
- [x] 6. Load schema into Supabase, push, publish on Pages, check live
