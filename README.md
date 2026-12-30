# 3D Monopoly 🎲🏙️

A 3D Monopoly game built with Three.js and Vite — realistic wooden-room environment, official rules, and AI opponents.

**Play:** https://newmonopoly.vercel.app

## Features

- 🎲 Full 3D board with dice, 8 classic tokens, houses and hotels
- 🏠 Realistic wooden room environment with dynamic lighting
- 👥 2–6 players: local multiplayer or up to 5 AI opponents
- 🧠 4 AI difficulty levels (Easy → Expert) that buy, auction, and trade
- 💰 Official rules: auctions, even building, mortgages, jail, Free Parking
- 🤝 Full trading system between all players
- 💾 3 titled save slots + autosave (localStorage)
- 🔊 Procedural sound effects via Web Audio API (no asset files)

## Tech Stack

- [Three.js](https://threejs.org/) — 3D rendering
- [Vite](https://vitejs.dev/) — build tool & dev server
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
