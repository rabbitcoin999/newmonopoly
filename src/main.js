// Main Entry Point for 3D Monopoly Game

import { GameController } from './core/GameController.js';
import { initFitToViewport } from './ui/fitToViewport.js';

// Wait for DOM to load
document.addEventListener('DOMContentLoaded', () => {
  console.log('🎲 3D Monopoly Game Loading...');
  
  // Create game controller
  const game = new GameController();
  
  // Store reference globally for debugging
  window.monopolyGame = game;
  
  initFitToViewport();
  
  console.log('✅ Game initialized! Configure players and click START GAME.');
});
