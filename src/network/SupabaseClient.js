// Supabase Client for Multiplayer
import { createClient } from '@supabase/supabase-js';

// Supabase project configuration
const SUPABASE_URL = 'https://nycoqyjnlurdvxaiugsz.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im55Y29xeWpubHVyZHZ4YWl1Z3N6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg3MTQ4NDMsImV4cCI6MjExNDI5MDg0M30.ElbaU37QU5j_SbII3xDWjUtluwmJPIksnXjT6yJYYXQ';

// Create the Supabase client singleton
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  realtime: {
    params: {
      eventsPerSecond: 10
    }
  }
});

// Generate a unique player ID for this session (persisted in localStorage)
export function getPlayerId() {
  let playerId = localStorage.getItem('monopoly_player_id');
  if (!playerId) {
    playerId = crypto.randomUUID();
    localStorage.setItem('monopoly_player_id', playerId);
  }
  return playerId;
}

// Get or set player name
export function getPlayerName() {
  return localStorage.getItem('monopoly_player_name') || 'Player';
}

export function setPlayerName(name) {
  localStorage.setItem('monopoly_player_name', name);
}

// Get preferred token
export function getPreferredToken() {
  return localStorage.getItem('monopoly_preferred_token') || 'car';
}

export function setPreferredToken(token) {
  localStorage.setItem('monopoly_preferred_token', token);
}

export default supabase;
