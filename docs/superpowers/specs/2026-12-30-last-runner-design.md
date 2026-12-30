# Last Runner: design

**Intent.** A real-life GPS chase for friends, based on the "Manhunt" reel the owner shared. Half are hunters, half runners, inside
a zone. Every few minutes runners are pinged on the map. Caught runners become hunters. The zone shrinks until one runner is left.

**Goals.** A website and an Android APK to send to friends; login; anyone can create a game and choose its settings; anyone can join.
**Non-goals.** App stores, payments, chat, public matchmaking. **Anti-goal.** Hunters being able to see runners between pings.

## Approaches
1. **Postgres rules behind one `sync` call (chosen).** Phones send their position every few seconds and get back only what they may see.
   One place holds the rules, so hidden positions never leave the server.
2. Phones share positions directly over a realtime channel. Simpler, but any player could read everyone's position.
3. A custom always-on game server. Most control, but costs money to host.

## Rules
- Lobby -> head start -> active -> ended. During the head start, hunters see no runners. The first ping is when hunters are released.
- A runner sees hunters only if "ping hunters too" is on. Runners see each other only if that setting is on.
- Catch check: `confirm` (hunter and runner both confirm; either can report it, no answer never counts), `code` (hunter types the 4-digit code on the runner's
  screen, 3 wrong tries locks for 60 s) or `instant`.
- Leaving the zone: warning, then after the grace time: shown live, becomes caught, or nothing.
- `last_runner` ends when one runner is left (if it began with only one, it plays to the timer). `survivors` ends at the timer.
- No runners left: hunters win. No hunters left: runners win. The host can end the game, change roles and remove players.
- Positions are erased when a game ends. Games are deleted after 7 days.

## Settings (default)
Zone centre and radius (500 m), final radius (40 m), shrink off/steps/smooth (steps), steps (4), shrink start/end (5/45 min), centre
moves (yes), outside penalty (reveal), grace (30 s); max players (20), hunters half/exact number (half), roles random/host picks
(random); head start (2 min), length (60 min); ping every (3 min), visible for (30 s), ping hunters (no), runners see runners (no);
caught becomes hunter/out (hunter), catch check (confirm); win (last_runner).

## How it is made
Vite + Preact + TypeScript, MapLibre with OpenFreeMap tiles, Supabase (login and database), Capacitor for Android with background
location. The website is hosted on GitHub Pages.
