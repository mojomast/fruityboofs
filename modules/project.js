/**
 * Project — save/load manager for Fruity Boofs DAW projects.
 * Handles serialization to localStorage slots and JSON file export/import.
 */

const DEFAULT_CHANNELS = ['trio', 'singer', 'chords', 'gesture', 'poke'];

function makeDefaultData(name = 'My Project') {
  const now = new Date().toISOString();
  return {
    name,
    bpm: 120,
    masterVolume: 0.7,
    channelVolumes: Object.fromEntries(DEFAULT_CHANNELS.map(ch => [ch, 0.8])),
    channelMutes: Object.fromEntries(DEFAULT_CHANNELS.map(ch => [ch, false])),
    patterns: [],
    currentPatternIndex: 0,
    dynamicTracks: [],          // [{trackId, engineType}] for spawned tracks
    createdAt: now,
    updatedAt: now,
  };
}

export class Project {
  static STORAGE_PREFIX = 'fruityboofs_';

  constructor() {
    this.data = makeDefaultData();
  }

  // -- Project lifecycle ----------------------------------------------------

  /** Reset to a blank project with the given name. */
  newProject(name = 'My Project') {
    this.data = makeDefaultData(name);
    return this.data;
  }

  /** Return a deep copy of the full project data object. */
  getProjectData() {
    return JSON.parse(JSON.stringify(this.data));
  }

  /** Replace project state wholesale (e.g. after loading). */
  setProjectData(data) {
    this.data = { ...makeDefaultData(), ...data };
  }

  // -- Scalar getters/setters -----------------------------------------------

  getName()          { return this.data.name; }
  setName(name)      { this.data.name = name; this.#touch(); }

  getBPM()           { return this.data.bpm; }
  setBPM(bpm)        { this.data.bpm = bpm; this.#touch(); }

  getMasterVolume()      { return this.data.masterVolume; }
  setMasterVolume(v)     { this.data.masterVolume = v; this.#touch(); }

  // -- Per-channel controls -------------------------------------------------

  getChannelVolume(ch)      { return this.data.channelVolumes[ch]; }
  setChannelVolume(ch, v)   { this.data.channelVolumes[ch] = v; this.#touch(); }

  getChannelMute(ch)        { return this.data.channelMutes[ch]; }
  setChannelMute(ch, v)     { this.data.channelMutes[ch] = v; this.#touch(); }

  // -- Pattern data ---------------------------------------------------------

  getPatterns()              { return this.data.patterns; }
  setPatterns(patterns)      { this.data.patterns = patterns; this.#touch(); }

  getCurrentPatternIndex()       { return this.data.currentPatternIndex; }
  setCurrentPatternIndex(i)      { this.data.currentPatternIndex = i; this.#touch(); }

  // -- localStorage persistence ---------------------------------------------

  /** Save current project to a named localStorage slot. */
  saveToLocalStorage(slotName) {
    const json = JSON.stringify(this.getProjectData());
    localStorage.setItem(Project.STORAGE_PREFIX + slotName, json);
  }

  /** Load project data from a named localStorage slot. Returns the data or null. */
  loadFromLocalStorage(slotName) {
    const raw = localStorage.getItem(Project.STORAGE_PREFIX + slotName);
    if (!raw) return null;
    const data = JSON.parse(raw);
    this.setProjectData(data);
    return this.data;
  }

  /** Return an array of saved slot names (prefix stripped). */
  listLocalStorageSlots() {
    const prefix = Project.STORAGE_PREFIX;
    const slots = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith(prefix)) slots.push(key.slice(prefix.length));
    }
    // Don't surface the internal autosave slot in normal listings.
    return slots.filter(s => s !== '_autosave');
  }

  /** Remove a saved slot from localStorage. */
  deleteFromLocalStorage(slotName) {
    localStorage.removeItem(Project.STORAGE_PREFIX + slotName);
  }

  /** Quick-save to a dedicated autosave slot. */
  autoSave() {
    this.saveToLocalStorage('_autosave');
  }

  /** Attempt to restore from the autosave slot. Returns data or null. */
  loadAutoSave() {
    return this.loadFromLocalStorage('_autosave');
  }

  // -- File export / import -------------------------------------------------

  /** Trigger a browser download of the project as a .json file. */
  exportToFile() {
    const json = JSON.stringify(this.getProjectData(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.data.name.replace(/\s+/g, '_')}.fruityboofs.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /**
   * Open a file picker, read the selected .json file, and load it.
   * Returns a Promise that resolves with the parsed project data.
   */
  importFromFile() {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json';

      input.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return reject(new Error('No file selected'));

        const reader = new FileReader();
        reader.onload = () => {
          try {
            const data = JSON.parse(reader.result);
            this.setProjectData(data);
            resolve(this.getProjectData());
          } catch (err) {
            reject(new Error('Invalid project file: ' + err.message));
          }
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsText(file);
      });

      input.click();
    });
  }

  // -- Internal helpers -----------------------------------------------------

  /** Bump the updatedAt timestamp. */
  #touch() {
    this.data.updatedAt = new Date().toISOString();
  }
}
