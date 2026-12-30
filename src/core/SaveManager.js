// Save/Load Manager - persists titled game saves to localStorage
//
// Storage layout (one localStorage key holding all slots):
// {
//   version: 1,
//   slots: {
//     "1": { title, savedAt, turn, preview: [...], state: {...} },
//     "2": { ... },
//     "3": { ... },
//     "auto": { ... }   // autosave slot (managed internally)
//   }
// }

const STORAGE_KEY = 'monopoly3d_saves_v1';
const SAVE_VERSION = 1;
export const SAVE_SLOTS = ['1', '2', '3', 'auto'];

export class SaveManager {
  constructor() {
    this.storage = window.localStorage;
  }

  // Read all saves (returns object; missing slots are undefined)
  getAll() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return { version: SAVE_VERSION, slots: {} };
      const data = JSON.parse(raw);
      if (data.version !== SAVE_VERSION) {
        console.warn('Save data version mismatch:', data.version);
      }
      return data;
    } catch (e) {
      console.error('Failed to read saves:', e);
      return { version: SAVE_VERSION, slots: {} };
    }
  }

  // Write all saves back to storage
  persistAll(data) {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error('Failed to write saves:', e);
      return false;
    }
  }

  // Save game state to a slot with a title
  // state: serialized game state (GameState.toJSON() output)
  // preview: [{ emoji, name, money, isAI }] for the slot list UI
  save(slot, title, state, preview) {
    const data = this.getAll();
    data.slots[slot] = {
      title: (title || this.generateDefaultTitle(state, preview)).trim(),
      savedAt: Date.now(),
      turn: state.turnNumber,
      preview,
      state
    };
    return this.persistAll(data);
  }

  // Load a save (returns the full save object or null)
  load(slot) {
    const data = this.getAll();
    const save = data.slots[slot];
    if (!save || !save.state) {
      console.warn('No save in slot:', slot);
      return null;
    }
    return save;
  }

  // Delete a save slot
  deleteSave(slot) {
    const data = this.getAll();
    delete data.slots[slot];
    return this.persistAll(data);
  }

  // List all slots for UI rendering (always returns all 4 slots in order)
  listSaves() {
    const data = this.getAll();
    return SAVE_SLOTS.map(slot => {
      const save = data.slots[slot];
      return {
        slot,
        isAuto: slot === 'auto',
        exists: !!save,
        title: save?.title || null,
        savedAt: save?.savedAt || null,
        turn: save?.turn || null,
        preview: save?.preview || []
      };
    });
  }

  // Check whether any save exists (for showing "Continue Game")
  hasAnySave() {
    const data = this.getAll();
    return Object.keys(data.slots).length > 0;
  }

  // Auto-generate a title when the player doesn't type one
  generateDefaultTitle(state, preview) {
    const turn = state?.turnNumber || 1;
    const leader = (preview || [])
      .filter(p => !p.isAI)
      .sort((a, b) => b.money - a.money)[0]
      || (preview || []).sort((a, b) => b.money - a.money)[0];
    return leader ? `Turn ${turn} - ${leader.name}` : `Turn ${turn}`;
  }
}

export default SaveManager;
