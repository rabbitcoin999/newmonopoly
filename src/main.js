// Main Entry Point for 3D Monopoly Game

import { GameController } from './core/GameController.js';
import { initFitToViewport } from './ui/fitToViewport.js';
import { MultiplayerScreen } from './ui/MultiplayerScreen.js';
import { WaitingRoom } from './ui/WaitingRoom.js';
import EventBus from './utils/EventBus.js';

// Wait for DOM to load
document.addEventListener('DOMContentLoaded', () => {
  console.log('🎲 3D Monopoly Game Loading...');
  
  // Create game controller
  const game = new GameController();
  
  // Initialize multiplayer UI components
  const multiplayerScreen = new MultiplayerScreen();
  const waitingRoom = new WaitingRoom();
  
  // Listen for multiplayer UI events
  EventBus.on('ui:showMultiplayer', () => {
    multiplayerScreen.show();
  });
  
  // Listen for multiplayer game start
  EventBus.on('multiplayer:startGame', (data) => {
    console.log('Starting multiplayer game:', data);
    waitingRoom.hide();
    waitingRoom.stopHostWatcher();
    game.startMultiplayerGame(data);
  });
  
  // Store reference globally for debugging
  window.monopolyGame = game;
  window.multiplayerScreen = multiplayerScreen;
  window.waitingRoom = waitingRoom;
  
  initFitToViewport();
  
  console.log('✅ Game initialized! Configure players and click START GAME.');
});
