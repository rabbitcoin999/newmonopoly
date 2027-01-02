# 3D Monopoly 🎲🏙️

A 3D Monopoly game built with Three.js and Vite — realistic wooden-room environment, official rules, and AI opponents.

**Play:** https://newmonopoly.vercel.app

## Features

- 🎲 Full 3D board with dice, 8 classic tokens, houses and hotels
- 🏠 Realistic wooden room environment with dynamic lighting
- 👥 2–6 players: local multiplayer or up to 5 AI opponents
- 🌐 **Online Multiplayer**: Create or join rooms, play with friends over the internet
- 🧠 4 AI difficulty levels (Easy → Expert) that buy, auction, and trade
- 💰 Official rules: auctions, even building, mortgages, jail, Free Parking
- 🤝 Full trading system between all players
- 💾 3 titled save slots + autosave (localStorage)
- 🔊 Procedural sound effects via Web Audio API (no asset files)

### Online Multiplayer

- **Create or Join Rooms**: Host a game with a 6-character room code, or join an existing room
- **Public & Private Rooms**: Browse public rooms or share private room codes with friends
- **Mixed Play**: Add AI players to fill empty slots in multiplayer games
- **Disconnect Handling**: If a player disconnects, AI takes over after 30 seconds (they can rejoin)
- **Turn Timer (optional)**: The host picks Off/30s/60s/90s when creating a room; everyone sees the countdown, animations pause it, and a timeout takes the safest default (roll, decline to buy, forced bail, trade expired, auto-resolved debt)
- **Host Authority**: The room host's browser runs the authoritative game state

## Tech Stack

- [Three.js](https://threejs.org/) — 3D rendering
- [Vite](https://vitejs.dev/) — build tool & dev server
- [Supabase](https://supabase.com/) — Realtime multiplayer backend (Database + Realtime channels)
- Vanilla JavaScript (ES modules)

## Getting Started

```bash
npm install
npm run dev      # dev server at http://localhost:3000
npm run build    # production build to dist/
```

## Project Structure

```
src/
  3d/      # Scene, board, tokens, dice, houses, room
  ai/      # AI player logic and property evaluation
  audio/   # Procedural Web Audio sound engine
  core/    # Game state, controller, rules, auction, cards
  ui/      # HUD, modals, setup screen
  utils/   # Event bus, constants, helpers
```

## Deployment

Pushes to `master` auto-deploy to production via Vercel.
