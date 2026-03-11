/**
 * Sequencer module for Fruity Boofs DAW.
 * Manages patterns with 5 instrument tracks and dispatches
 * step data to AudioWorkletNodes on each transport tick.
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
  trio:    ['timbre'],
  singer:  ['shape', 'aspiration', 'velum'],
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
    this.pattern = null;      // current pattern
    this._trioGateOpen = false; // internal trio gate state
    this.pattern = this.createPattern('Pattern 1', 16);
  }

  /** Store references to the AudioWorkletNodes for each instrument. */
  setModuleNodes(nodes) {
    this.nodes = { ...nodes };
  }

  // --- Pattern management ---------------------------------------------------

  createPattern(name = 'New Pattern', steps = 16) {
    return {
      id: makeId(),
      name,
      steps,
      tracks: createEmptyTracks(steps),
      automation: createEmptyAutomation(steps),
    };
  }

  getPattern() {
    return this.pattern;
  }

  setPattern(pattern) {
    this.pattern = pattern;
    this._trioGateOpen = false;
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
    return DEFAULTS[track] === true ? true : { ...DEFAULTS[track] };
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
    this.pattern.tracks[track].fill(null);
    if (track === 'trio') this._trioGateOpen = false;
  }

  clearPattern() {
    for (const track of TRACK_NAMES) this.clearTrack(track);
  }

  // --- Playback dispatch -----------------------------------------------------

  /**
   * Called by the Transport on each step. Reads step data from the current
   * pattern and sends the appropriate messages to each AudioWorkletNode.
   * @param {number} stepIndex - current step (0-based, wraps with pattern length)
   * @param {number} time      - AudioContext time for scheduling
   */
  executeStep(stepIndex, time) {
    const { tracks } = this.pattern;
    const idx = stepIndex % this.pattern.steps;

    this._executeTrio(tracks.trio[idx], time);
    this._executeSinger(tracks.singer[idx], time);
    this._executeChords(tracks.chords[idx], time);
    this._executeGesture(tracks.gesture[idx], time);
    this._executePoke(tracks.poke[idx], time);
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

  // --- Serialization ---------------------------------------------------------

  toJSON() {
    return {
      id: this.pattern.id,
      name: this.pattern.name,
      steps: this.pattern.steps,
      tracks: this.pattern.tracks,
      automation: this.pattern.automation ?? {},
    };
  }

  fromJSON(data) {
    this.pattern = {
      id: data.id ?? makeId(),
      name: data.name ?? 'Imported',
      steps: data.steps ?? 16,
      tracks: { ...createEmptyTracks(data.steps ?? 16) },
      automation: createEmptyAutomation(data.steps ?? 16),
    };
    // Overlay saved track data (guards against missing keys)
    for (const track of TRACK_NAMES) {
      if (data.tracks?.[track]) {
        const src = data.tracks[track];
        for (let i = 0; i < this.pattern.steps; i++) {
          this.pattern.tracks[track][i] = src[i] ?? null;
        }
      }
    }
    // Overlay saved automation data
    if (data.automation) {
      for (const track of TRACK_NAMES) {
        if (data.automation[track]) {
          for (const param in data.automation[track]) {
            if (this.pattern.automation[track]) {
              this.pattern.automation[track][param] = data.automation[track][param] ?? [];
            }
          }
        }
      }
    }
    this._trioGateOpen = false;
    return this.pattern;
  }
}

export { Sequencer, CHORDS, AUTOMATION_DEFS };
