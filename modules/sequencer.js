/**
 * Sequencer module for Fruity Boofs DAW.
 * Manages patterns with instrument tracks and dispatches
 * step data to AudioWorkletNodes on each transport tick.
 * Supports both the original 5 tracks and dynamically spawned tracks.
 */

const CHORDS = [
  { name: "I",       offsets: [0, 7, 0, 4] },
  { name: "ii",      offsets: [-2, 7, 0, 2] },
  { name: "I/3",     offsets: [0, 7, 4, 5] },
  { name: "IV",      offsets: [0, 4, 5, 7] },
  { name: "vi",      offsets: [-4, 3, 0, 8] },
  { name: "V",       offsets: [-5, 5, 2, 10] },
  { name: "Oct",     offsets: [-12, 0, 4, 12] },
  { name: "Oct+2",   offsets: [-12, 14, 4, 12] },
  { name: "Oct0",    offsets: [-12, 12, 4, 12] },
  { name: "Oct+4",   offsets: [-12, 16, 2, 12] },
  { name: "Oct+5",   offsets: [-12, 16, 5, 12] },
  { name: "Oct+2b",  offsets: [-12, 14, 5, 12] },
];

const TRACK_NAMES = ['trio', 'singer', 'chords', 'gesture', 'poke'];

/** Default step values per track (used when toggling a step on). */
const DEFAULTS = {
  trio:    { pitch: 0.5, timbre: 0.5 },
  singer:  { pitch: 60 },
  chords:  { chordIndex: 0 },
  gesture: { tempo: 120 },
  poke:    true,
};

/** Default step values keyed by engine type (for spawned tracks). */
const DEFAULTS_BY_TYPE = {
  trio:    { pitch: 0.5, timbre: 0.5 },
  singer:  { pitch: 60 },
  chords:  { chordIndex: 0 },
  gesture: { tempo: 120 },
  poke:    true,
};

function makeId() {
  return crypto.randomUUID?.() ?? Math.random().toString(36).slice(2, 10);
}

function createEmptyTracks(steps) {
  const tracks = {};
  for (const name of TRACK_NAMES) tracks[name] = new Array(steps).fill(null);
  return tracks;
}

/** Default automation lane definitions per track. */
const AUTOMATION_DEFS = {
  trio:    ['timbre', 'pitch'],
  singer:  ['shape', 'aspiration', 'velum', 'noise_floor', 'length'],
  chords:  ['base'],
  gesture: ['tempo'],
  poke:    [],
};

function createEmptyAutomation(steps) {
  const auto = {};
  for (const track of TRACK_NAMES) {
    auto[track] = {};
    for (const param of (AUTOMATION_DEFS[track] || [])) {
      auto[track][param] = []; // breakpoints: [{step, value}]
    }
  }
  return auto;
}

class Sequencer {
  constructor() {
    this.nodes = {};          // AudioWorkletNode refs keyed by track name
    this.patterns = [];       // array of all patterns
    this.currentIndex = 0;    // index into patterns[]
    this.pattern = null;      // current pattern (alias)
    this._trioGateOpen = false; // internal trio gate state (original trio track)

    // Dynamic track support
    this._dynamicTracks = [];     // ordered list of dynamic track IDs
    this._trackTypes = {};        // trackId -> engine type ('trio','singer',etc.)
    this._dynamicGates = {};      // trackId -> boolean (for trio-type dynamic tracks)

    this.patterns.push(this.createPattern('Pattern 1', 16));
    this.pattern = this.patterns[0];
  }

  /** Store references to the AudioWorkletNodes for each instrument. */
  setModuleNodes(nodes) {
    this.nodes = { ...nodes };
  }

  // --- Dynamic track management -----------------------------------------------

  /**
   * Register a dynamically spawned track.
   * Adds empty step data for this track in ALL patterns.
   * @param {string} trackId - unique track identifier (e.g. 'singer_1')
   * @param {string} engineType - engine type ('trio','singer','chords','gesture','poke')
   * @param {AudioWorkletNode} node - the AudioWorkletNode for this track
   */
  addDynamicTrack(trackId, engineType, node) {
    this._dynamicTracks.push(trackId);
    this._trackTypes[trackId] = engineType;
    this.nodes[trackId] = node;
    if (engineType === 'trio') this._dynamicGates[trackId] = false;

    // Add empty step arrays for this track in every pattern
    for (const pat of this.patterns) {
      pat.tracks[trackId] = new Array(pat.steps).fill(null);
      if (!pat.automation) pat.automation = {};
      pat.automation[trackId] = {};
    }
  }

  /**
   * Remove a dynamically spawned track from all patterns.
   * @param {string} trackId
   */
  removeDynamicTrack(trackId) {
    const idx = this._dynamicTracks.indexOf(trackId);
    if (idx !== -1) this._dynamicTracks.splice(idx, 1);
    delete this._trackTypes[trackId];
    delete this._dynamicGates[trackId];
    delete this.nodes[trackId];

    // Remove step data and automation from all patterns
    for (const pat of this.patterns) {
      delete pat.tracks[trackId];
      if (pat.automation) delete pat.automation[trackId];
    }
  }

  /** Get the ordered list of dynamic track IDs. */
  getDynamicTracks() {
    return [...this._dynamicTracks];
  }

  /** Get the engine type for a track (works for both original and dynamic). */
  getTrackType(trackId) {
    if (TRACK_NAMES.includes(trackId)) return trackId;
    return this._trackTypes[trackId] ?? null;
  }

  /** Get all track names (original + dynamic). */
  getAllTrackNames() {
    return [...TRACK_NAMES, ...this._dynamicTracks];
  }

  // --- Pattern management ---------------------------------------------------

  createPattern(name = 'New Pattern', steps = 16) {
    const pat = {
      id: makeId(),
      name,
      steps,
      tracks: createEmptyTracks(steps),
      automation: createEmptyAutomation(steps),
    };
    // Also create empty tracks for any registered dynamic tracks
    for (const trackId of this._dynamicTracks) {
      pat.tracks[trackId] = new Array(steps).fill(null);
      pat.automation[trackId] = {};
    }
    return pat;
  }

  getPattern() {
    return this.pattern;
  }

  setPattern(pattern) {
    this.pattern = pattern;
    this._trioGateOpen = false;
  }

  /** Get the full patterns array. */
  getPatterns() {
    return this.patterns;
  }

  /** Get current pattern index. */
  getCurrentIndex() {
    return this.currentIndex;
  }

  /** Switch to pattern at index i. */
  switchToPattern(i) {
    if (i < 0 || i >= this.patterns.length) return;
    this.currentIndex = i;
    this.pattern = this.patterns[i];
    this._trioGateOpen = false;
  }

  /** Add a new empty pattern and return its index. */
  addPattern(name, steps) {
    const s = steps ?? this.pattern?.steps ?? 16;
    const n = name ?? `Pattern ${this.patterns.length + 1}`;
    const pat = this.createPattern(n, s);
    this.patterns.push(pat);
    return this.patterns.length - 1;
  }

  /** Duplicate current pattern, append it, return new index. */
  duplicatePattern() {
    const src = this.pattern;
    const dup = JSON.parse(JSON.stringify(src));
    dup.id = makeId();
    dup.name = src.name + ' copy';
    this.patterns.push(dup);
    return this.patterns.length - 1;
  }

  /** Delete pattern at index i. Cannot delete the last pattern. */
  deletePattern(i) {
    if (this.patterns.length <= 1) return false;
    this.patterns.splice(i, 1);
    if (this.currentIndex >= this.patterns.length) {
      this.currentIndex = this.patterns.length - 1;
    }
    this.pattern = this.patterns[this.currentIndex];
    this._trioGateOpen = false;
    return true;
  }

  /** Rename pattern at index i. */
  renamePattern(i, name) {
    if (i >= 0 && i < this.patterns.length) {
      this.patterns[i].name = name;
    }
  }

  // --- Step editing ----------------------------------------------------------

  /** Toggle a step between its default value and null. */
  toggleStep(track, stepIndex) {
    const arr = this.pattern.tracks[track];
    arr[stepIndex] = arr[stepIndex] != null ? null : this.getDefaultStepData(track);
  }

  setStepData(track, stepIndex, data) {
    this.pattern.tracks[track][stepIndex] = data;
  }

  getStepData(track, stepIndex) {
    return this.pattern.tracks[track][stepIndex];
  }

  getDefaultStepData(track) {
    // Check original defaults first
    if (DEFAULTS[track] != null) {
      return DEFAULTS[track] === true ? true : { ...DEFAULTS[track] };
    }
    // Dynamic track: look up by engine type
    const engineType = this._trackTypes[track];
    if (engineType && DEFAULTS_BY_TYPE[engineType] != null) {
      return DEFAULTS_BY_TYPE[engineType] === true ? true : { ...DEFAULTS_BY_TYPE[engineType] };
    }
    return true;
  }

  // --- Automation data -------------------------------------------------------

  /** Get breakpoints for a track's parameter. */
  getAutomation(track, param) {
    return this.pattern.automation?.[track]?.[param] ?? [];
  }

  /** Set breakpoints for a track's parameter. */
  setAutomation(track, param, breakpoints) {
    if (!this.pattern.automation) this.pattern.automation = createEmptyAutomation(this.pattern.steps);
    if (!this.pattern.automation[track]) this.pattern.automation[track] = {};
    this.pattern.automation[track][param] = breakpoints;
  }

  /** Clear all automation for a track. */
  clearTrackAutomation(track) {
    if (!this.pattern.automation?.[track]) return;
    for (const param in this.pattern.automation[track]) {
      this.pattern.automation[track][param] = [];
    }
  }

  // --- Clearing --------------------------------------------------------------

  clearTrack(track) {
    if (!this.pattern.tracks[track]) return;
    this.pattern.tracks[track].fill(null);
    if (track === 'trio') this._trioGateOpen = false;
    if (this._dynamicGates[track] != null) this._dynamicGates[track] = false;
  }

  clearPattern() {
    for (const track of TRACK_NAMES) this.clearTrack(track);
    for (const track of this._dynamicTracks) this.clearTrack(track);
  }

  // --- Playback dispatch -----------------------------------------------------

  /**
   * Silence all engines. Called when transport stops to ensure no lingering sound.
   * Closes the trio gate and resets internal state for all tracks.
   */
  silenceAll() {
    // Original trio
    if (this._trioGateOpen) {
      this._post('trio', { type: 'off' });
      this._trioGateOpen = false;
    }
    // Dynamic trio-type tracks
    for (const trackId of this._dynamicTracks) {
      if (this._dynamicGates[trackId]) {
        this._post(trackId, { type: 'off' });
        this._dynamicGates[trackId] = false;
      }
    }
  }

  /**
   * Called by the Transport on each step. Reads step data from the current
   * pattern and sends the appropriate messages to each AudioWorkletNode.
   * @param {number} stepIndex - current step (0-based, wraps with pattern length)
   * @param {number} time      - AudioContext time for scheduling
   */
  executeStep(stepIndex, time) {
    const { tracks } = this.pattern;
    const idx = stepIndex % this.pattern.steps;

    // Original 5 tracks
    this._executeTrio(tracks.trio[idx], time);
    this._executeSinger(tracks.singer[idx], time);
    this._executeChords(tracks.chords[idx], time);
    this._executeGesture(tracks.gesture[idx], time);
    this._executePoke(tracks.poke[idx], time);

    // Dynamic tracks
    for (const trackId of this._dynamicTracks) {
      const data = tracks[trackId]?.[idx] ?? null;
      this._executeDynamic(trackId, data, time);
    }
  }

  // -- Per-track dispatch helpers --

  _post(track, msg) {
    this.nodes[track]?.port.postMessage(msg);
  }

  _executeTrio(data, time) {
    if (data != null) {
      // Active step: open gate (if not already) and send pitch/timbre
      if (!this._trioGateOpen) {
        this._post('trio', { type: 'on' });
        this._trioGateOpen = true;
      }
      this._post('trio', { type: 'move', x: data.pitch, y: data.timbre });
    } else if (this._trioGateOpen) {
      // Empty step after an active one: close gate
      this._post('trio', { type: 'off' });
      this._trioGateOpen = false;
    }
  }

  _executeSinger(data, time) {
    if (data == null) return;
    this._post('singer', { type: 'pitch', data: data.pitch });
    if (data.shape != null) this._post('singer', { type: 'shape', data: data.shape });
    if (data.aspiration != null) this._post('singer', { type: 'aspiration', data: data.aspiration });
    if (data.velum != null) this._post('singer', { type: 'velum', data: data.velum });
    if (data.noise_floor != null) this._post('singer', { type: 'noise_floor', data: data.noise_floor });
  }

  _executeChords(data, time) {
    if (data == null) return;
    const chord = CHORDS[data.chordIndex] ?? CHORDS[0];
    const base = data.base ?? 63;
    const transposed = chord.offsets.map(o => o + base);
    this._post('chords', { type: 'chord', data: transposed });
  }

  _executeGesture(data, time) {
    if (data == null) return;
    this._post('gesture', { type: 'tempo', data: data.tempo });
  }

  _executePoke(data, time) {
    if (data == null) return;
    this._post('poke', { type: 'poke' });
  }

  /**
   * Execute a step for a dynamically spawned track.
   * Dispatches based on the track's engine type.
   */
  _executeDynamic(trackId, data, time) {
    const engineType = this._trackTypes[trackId];
    if (!engineType) return;

    switch (engineType) {
      case 'trio':
        if (data != null) {
          if (!this._dynamicGates[trackId]) {
            this._post(trackId, { type: 'on' });
            this._dynamicGates[trackId] = true;
          }
          this._post(trackId, { type: 'move', x: data.pitch, y: data.timbre });
        } else if (this._dynamicGates[trackId]) {
          this._post(trackId, { type: 'off' });
          this._dynamicGates[trackId] = false;
        }
        break;
      case 'singer':
        if (data == null) return;
        this._post(trackId, { type: 'pitch', data: data.pitch });
        if (data.shape != null) this._post(trackId, { type: 'shape', data: data.shape });
        if (data.aspiration != null) this._post(trackId, { type: 'aspiration', data: data.aspiration });
        if (data.velum != null) this._post(trackId, { type: 'velum', data: data.velum });
        if (data.noise_floor != null) this._post(trackId, { type: 'noise_floor', data: data.noise_floor });
        break;
      case 'chords':
        if (data == null) return;
        {
          const chord = CHORDS[data.chordIndex] ?? CHORDS[0];
          const base = data.base ?? 63;
          const transposed = chord.offsets.map(o => o + base);
          this._post(trackId, { type: 'chord', data: transposed });
        }
        break;
      case 'gesture':
        if (data == null) return;
        this._post(trackId, { type: 'tempo', data: data.tempo });
        break;
      case 'poke':
        if (data == null) return;
        this._post(trackId, { type: 'poke' });
        break;
    }
  }

  // --- Serialization ---------------------------------------------------------

  /** Serialize current pattern (backward compat). */
  toJSON() {
    return {
      id: this.pattern.id,
      name: this.pattern.name,
      steps: this.pattern.steps,
      tracks: this.pattern.tracks,
      automation: this.pattern.automation ?? {},
    };
  }

  /** Serialize all patterns + current index + dynamic track metadata. */
  toJSONAll() {
    return {
      patterns: this.patterns.map(p => ({
        id: p.id,
        name: p.name,
        steps: p.steps,
        tracks: p.tracks,
        automation: p.automation ?? {},
      })),
      currentIndex: this.currentIndex,
      dynamicTracks: this._dynamicTracks.map(id => ({
        trackId: id,
        engineType: this._trackTypes[id],
      })),
    };
  }

  /** Load a single pattern (backward compat). */
  fromJSON(data) {
    const pat = this._parsePatternData(data);
    this.patterns = [pat];
    this.currentIndex = 0;
    this.pattern = pat;
    this._trioGateOpen = false;
    return this.pattern;
  }

  /** Load all patterns from saved data. */
  fromJSONAll(data) {
    if (!data.patterns || !data.patterns.length) return;
    this.patterns = data.patterns.map(p => this._parsePatternData(p));
    this.currentIndex = data.currentIndex ?? 0;
    if (this.currentIndex >= this.patterns.length) this.currentIndex = 0;
    this.pattern = this.patterns[this.currentIndex];
    this._trioGateOpen = false;
  }

  /** Parse a single pattern data object into a full pattern. */
  _parsePatternData(data) {
    const pat = {
      id: data.id ?? makeId(),
      name: data.name ?? 'Imported',
      steps: data.steps ?? 16,
      tracks: { ...createEmptyTracks(data.steps ?? 16) },
      automation: createEmptyAutomation(data.steps ?? 16),
    };
    // Load original track data
    for (const track of TRACK_NAMES) {
      if (data.tracks?.[track]) {
        const src = data.tracks[track];
        for (let i = 0; i < pat.steps; i++) {
          pat.tracks[track][i] = src[i] ?? null;
        }
      }
    }
    // Load dynamic track data (any keys not in TRACK_NAMES)
    if (data.tracks) {
      for (const key of Object.keys(data.tracks)) {
        if (!TRACK_NAMES.includes(key)) {
          pat.tracks[key] = new Array(pat.steps).fill(null);
          const src = data.tracks[key];
          if (Array.isArray(src)) {
            for (let i = 0; i < pat.steps && i < src.length; i++) {
              pat.tracks[key][i] = src[i] ?? null;
            }
          }
        }
      }
    }
    // Load automation
    if (data.automation) {
      for (const track of TRACK_NAMES) {
        if (data.automation[track]) {
          for (const param in data.automation[track]) {
            if (pat.automation[track]) {
              pat.automation[track][param] = data.automation[track][param] ?? [];
            }
          }
        }
      }
      // Dynamic track automation
      for (const key of Object.keys(data.automation)) {
        if (!TRACK_NAMES.includes(key)) {
          pat.automation[key] = {};
          for (const param in data.automation[key]) {
            pat.automation[key][param] = data.automation[key][param] ?? [];
          }
        }
      }
    }
    return pat;
  }
}

export { Sequencer, CHORDS, AUTOMATION_DEFS };
