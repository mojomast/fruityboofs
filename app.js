/**
 * app.js - Main entry point for Fruity Boofs.
 * Wires up AudioContext, mixer, synth modules, transport, sequencer,
 * project save/load, MIDI input, step grid UI, and keyboard shortcuts.
 */

import { Mixer } from './modules/mixer.js';
import { TrioModule } from './modules/trio.js';
import { SingerModule } from './modules/singer.js';
import { ChordsModule } from './modules/chords.js';
import { GestureModule, DEFAULT_MELODY, DURATION_PRESETS, BEHAVIOR_PRESETS, BASE_PITCH } from './modules/gesture.js';
import { PokeModule } from './modules/poke.js';
import { Transport } from './modules/transport.js';
import { Sequencer, CHORDS, AUTOMATION_DEFS } from './modules/sequencer.js';
import { Project } from './modules/project.js';
import { MIDIInput } from './modules/midi-input.js';
import { PianoRoll, trioRows, midiRows, chordRows } from './modules/piano-roll.js';
import { AutomationLane } from './modules/automation-lane.js';
import { GestureMelodyEditor } from './modules/gesture-melody.js';
import { TrackSpawner, ALWAYS_ON_TYPES } from './modules/track-spawner.js';
import { Visualizer } from './modules/visualizer.js';
import { UndoManager } from './modules/undo.js';
import { ArrangementView } from './modules/arrangement.js';

const AudioCtx = window.AudioContext || window.webkitAudioContext;

let audioContext = null;
let mixer = null;
let transport = null;
let sequencer = null;
let project = null;
let midi = null;

const modules = {};
const TRACK_NAMES = ['trio', 'singer', 'chords', 'gesture', 'poke'];
const ALWAYS_ON = ['singer', 'chords', 'gesture'];
const pianoRolls = {};  // trio, singer, chords
const autoLanes = {};   // {track: {param: AutomationLane}}
let gestureMelodyEditor = null;
let trackSpawner = null;
let visualizer = null;
let undoManager = null;
let arrangementView = null;
const spawnedTracks = {}; // trackId -> { trackId, node, gainNode, engineType, isAlwaysOn }
const spawnedPianoRolls = {}; // trackId -> PianoRoll
const spawnedAutoLanes = {}; // trackId -> {param: AutomationLane}
let activeTrackTarget = {}; // engineType -> trackId|null (null = original)

// ── Audio init ───────────────────────────────────────────────

async function initAudio() {
    audioContext = new AudioCtx();
    mixer = new Mixer(audioContext);

    const gains = {};
    // Singer, Chords, and Gesture always produce sound from the moment
    // their WASM loads.  Start them silent; the sequencer / UI will
    // unmute them when the user actually triggers something.
    for (const name of TRACK_NAMES) {
        gains[name] = mixer.createChannel(name, ALWAYS_ON.includes(name) ? 0 : 0.8);
        if (ALWAYS_ON.includes(name)) {
            mixer.channels[name].volume = 0.8;   // remember desired level
            mixer.channels[name].muted = true;    // mark as muted
            mixer.channels[name].suppressed = true; // suppress until transport plays
        }
    }

    modules.trio    = new TrioModule(audioContext, gains.trio);
    modules.singer  = new SingerModule(audioContext, gains.singer);
    modules.chords  = new ChordsModule(audioContext, gains.chords);
    modules.gesture = new GestureModule(audioContext, gains.gesture);
    modules.poke    = new PokeModule(audioContext, gains.poke);

    for (const name of TRACK_NAMES) {
        try {
            await modules[name].init();
            console.log(`[fruityboofs] ${name} initialized`);
        } catch (err) {
            console.error(`[fruityboofs] Failed to init ${name}:`, err);
        }
    }

    // Sync mute button visuals for always-on engines
    for (const name of ALWAYS_ON) {
        const btn = document.querySelector(`.btn-mute[data-module="${name}"]`);
        if (btn) btn.classList.add('muted');
    }

    audioContext.resume();
    initTransport();
    initSequencer();
    initPianoRolls();
    initGestureMelodyEditor();
    initAutomationLanes();
    initProject();
    initMIDI();
    startVuMeters();
    initTrackSpawner();
    initVisualizer();
    initUndoManager();
    initArrangement();
}

// ── Transport ────────────────────────────────────────────────

function initTransport() {
    transport = new Transport(audioContext);

    transport.onStep((step, time) => {
        sequencer.executeStep(step, time);
        highlightStep(step);
        const patSteps = sequencer.getPattern().steps;
        const wrappedStep = step % patSteps;
        // Update piano roll playheads
        for (const name in pianoRolls) {
            pianoRolls[name].highlightStep(wrappedStep);
        }
        for (const trackId in spawnedPianoRolls) {
            spawnedPianoRolls[trackId].highlightStep(wrappedStep);
        }
        // Update automation lane playheads & dispatch values
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) {
                const lane = autoLanes[track][param];
                lane.highlightStep(wrappedStep);
                // Dispatch interpolated value to engine
                const vals = lane.getStepValues();
                const val = vals[wrappedStep];
                if (val != null) dispatchAutomation(track, param, val);
            }
        }
    });

    transport.onPositionChange((pos) => {
        const bar  = pos.bar + 1;
        const beat = pos.beat + 1;
        const step = (pos.step % 4) + 1;
        document.getElementById('position-display').textContent =
            `${bar}.${beat}.${step}`;
    });

    document.getElementById('btn-play').addEventListener('click', () => {
        // Unsuppress always-on engines when playback starts
        if (mixer) {
            mixer.unsuppressAlwaysOn(ALWAYS_ON);
            for (const trackId in spawnedTracks) {
                if (spawnedTracks[trackId].isAlwaysOn) mixer.unsuppressChannel(trackId);
            }
        }
        transport.play();
        document.getElementById('btn-play').classList.add('playing');
        document.getElementById('btn-pause').classList.remove('paused');
    });

    document.getElementById('btn-pause').addEventListener('click', () => {
        if (transport.isPlaying()) {
            transport.pause();
            document.getElementById('btn-pause').classList.add('paused');
            document.getElementById('btn-play').classList.remove('playing');
        } else {
            if (mixer) {
                mixer.unsuppressAlwaysOn(ALWAYS_ON);
                for (const trackId in spawnedTracks) {
                    if (spawnedTracks[trackId].isAlwaysOn) mixer.unsuppressChannel(trackId);
                }
            }
            transport.play();
            document.getElementById('btn-pause').classList.remove('paused');
            document.getElementById('btn-play').classList.add('playing');
        }
    });

    document.getElementById('btn-stop').addEventListener('click', () => {
        // Clean up arrangement playback if active
        if (_arrPlayback) stopArrangementPlayback();
        transport.stop();
        document.getElementById('btn-play').classList.remove('playing');
        document.getElementById('btn-pause').classList.remove('paused');
        clearStepHighlights();
        for (const name in pianoRolls) pianoRolls[name].clearHighlight();
        for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].clearHighlight();
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) autoLanes[track][param].clearHighlight();
        }
    });

    // Master silence callback — fires on any transport.stop()
    // Closes trio gate, suppresses always-on engines (original + dynamic)
    transport.onStop(() => {
        if (sequencer) sequencer.silenceAll();
        if (mixer) {
            mixer.suppressAlwaysOn(ALWAYS_ON);
            // Also suppress dynamic always-on tracks
            for (const trackId in spawnedTracks) {
                if (spawnedTracks[trackId].isAlwaysOn) {
                    mixer.suppressChannel(trackId);
                }
            }
        }
    });

    document.getElementById('bpm-input').addEventListener('input', (e) => {
        const bpm = +e.target.value;
        if (bpm >= 40 && bpm <= 200) {
            transport.setBPM(bpm);
            if (project) project.setBPM(bpm);
            // Sync gesture module to master tempo
            if (modules.gesture?.node) {
                modules.gesture.node.setTempo(bpm);
                document.getElementById('gesture-tempo').value = bpm;
                document.getElementById('gesture-tempo-val').textContent = `${bpm} BPM`;
            }
        }
    });

    document.getElementById('step-count-select').addEventListener('change', (e) => {
        const count = +e.target.value;
        transport.setStepCount(count);
        rebuildStepGrid(count);
    });
}

// ── Sequencer ────────────────────────────────────────────────

function initSequencer() {
    sequencer = new Sequencer();

    // Give sequencer refs to the AudioWorkletNodes
    const nodes = {};
    for (const name of TRACK_NAMES) {
        nodes[name] = modules[name]?.node ?? null;
    }
    sequencer.setModuleNodes(nodes);

    buildStepGrid(16);

    // Toolbar buttons
    document.getElementById('btn-clear-pattern').addEventListener('click', () => {
        sequencer.clearPattern();
        buildStepGrid(sequencer.getPattern().steps);
        syncPianoRollsFromSequencer();
        // Clear all automation lanes
        for (const track in autoLanes) clearAutoLanesForTrack(track);
        autoSave();
    });

    document.getElementById('btn-randomize').addEventListener('click', () => {
        const steps = sequencer.getPattern().steps;
        for (let i = 0; i < steps; i++) {
            sequencer.setStepData('poke', i, Math.random() > 0.6 ? true : null);
        }
        buildStepGrid(steps);
        syncPianoRollsFromSequencer();
        autoSave();
    });

    // Undo/Redo buttons
    document.getElementById('btn-undo')?.addEventListener('click', performUndo);
    document.getElementById('btn-redo')?.addEventListener('click', performRedo);

    initPatternBar();
}

function buildStepGrid(stepCount) {
    // Original tracks
    for (const track of TRACK_NAMES) {
        _buildStepGridForTrack(track, stepCount);
    }
    // Dynamic tracks
    for (const trackId in spawnedTracks) {
        _buildStepGridForTrack(trackId, stepCount);
    }
}

function _buildStepGridForTrack(track, stepCount) {
    const container = document.querySelector(
        `.seq-track-steps[data-track="${track}"]`
    );
    if (!container) return;
    container.innerHTML = '';
    for (let i = 0; i < stepCount; i++) {
        const cell = document.createElement('div');
        cell.className = 'seq-step';
        cell.dataset.step = i;
        if (i % 4 === 0) cell.classList.add('beat-start');

        const data = sequencer.getStepData(track, i);
        if (data != null) cell.classList.add('active');

        cell.addEventListener('click', () => {
            sequencer.toggleStep(track, i);
            cell.classList.toggle('active');
            syncPianoRollsFromSequencer();
            autoSave();
        });

        container.appendChild(cell);
    }
}

function rebuildStepGrid(count) {
    // Create a new pattern with the right size, preserving data where possible
    const old = sequencer.getPattern();
    const fresh = sequencer.createPattern(old.name, count);
    fresh.id = old.id; // preserve identity

    // Copy original track data
    for (const track of TRACK_NAMES) {
        for (let i = 0; i < count && i < old.steps; i++) {
            fresh.tracks[track][i] = old.tracks[track][i];
        }
    }

    // Copy dynamic track data
    for (const trackId in spawnedTracks) {
        fresh.tracks[trackId] = new Array(count).fill(null);
        if (old.tracks[trackId]) {
            for (let i = 0; i < count && i < old.steps; i++) {
                fresh.tracks[trackId][i] = old.tracks[trackId][i];
            }
        }
    }

    // Preserve automation data (all tracks)
    if (old.automation) {
        for (const track in old.automation) {
            if (!fresh.automation[track]) fresh.automation[track] = {};
            for (const param in old.automation[track]) {
                fresh.automation[track][param] = old.automation[track][param] ?? [];
            }
        }
    }

    // Replace in patterns array
    const idx = sequencer.getCurrentIndex();
    sequencer.getPatterns()[idx] = fresh;
    sequencer.setPattern(fresh);
    buildStepGrid(count);
    // Resize piano rolls
    for (const name in pianoRolls) pianoRolls[name].setSteps(count);
    for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].setSteps(count);
    // Resize automation lanes
    for (const track in autoLanes) {
        for (const param in autoLanes[track]) autoLanes[track][param].setSteps(count);
    }
    syncPianoRollsFromSequencer();
}

function highlightStep(step) {
    document.querySelectorAll('.seq-step.current').forEach(el =>
        el.classList.remove('current')
    );
    // Original tracks
    for (const track of TRACK_NAMES) {
        const container = document.querySelector(
            `.seq-track-steps[data-track="${track}"]`
        );
        const cell = container?.children[step];
        if (cell) cell.classList.add('current');
    }
    // Dynamic tracks
    for (const trackId in spawnedTracks) {
        const container = document.querySelector(
            `.seq-track-steps[data-track="${trackId}"]`
        );
        const cell = container?.children[step];
        if (cell) cell.classList.add('current');
    }
}

function clearStepHighlights() {
    document.querySelectorAll('.seq-step.current').forEach(el =>
        el.classList.remove('current')
    );
}

// ── Pattern Management ──────────────────────────────────────

function initPatternBar() {
    refreshPatternSlots();

    document.getElementById('btn-new-pattern')?.addEventListener('click', () => {
        const idx = sequencer.addPattern();
        sequencer.switchToPattern(idx);
        switchToCurrentPattern();
        autoSave();
    });

    document.getElementById('btn-dup-pattern')?.addEventListener('click', () => {
        const idx = sequencer.duplicatePattern();
        sequencer.switchToPattern(idx);
        switchToCurrentPattern();
        autoSave();
    });

    document.getElementById('btn-del-pattern')?.addEventListener('click', () => {
        if (sequencer.getPatterns().length <= 1) return;
        if (!confirm('Delete this pattern?')) return;
        sequencer.deletePattern(sequencer.getCurrentIndex());
        switchToCurrentPattern();
        autoSave();
    });
}

/** Rebuild the pattern slot buttons from sequencer state. */
function refreshPatternSlots() {
    const container = document.getElementById('pattern-slots');
    if (!container) return;
    container.innerHTML = '';
    const patterns = sequencer.getPatterns();
    const currentIdx = sequencer.getCurrentIndex();

    patterns.forEach((pat, i) => {
        const btn = document.createElement('button');
        btn.className = 'pattern-slot' + (i === currentIdx ? ' active' : '');
        btn.textContent = pat.name;
        btn.title = `Switch to ${pat.name}`;
        btn.addEventListener('click', () => {
            sequencer.switchToPattern(i);
            switchToCurrentPattern();
            autoSave();
        });
        // Double-click to rename
        btn.addEventListener('dblclick', () => {
            const newName = prompt('Rename pattern:', pat.name);
            if (newName && newName.trim()) {
                sequencer.renamePattern(i, newName.trim());
                refreshPatternSlots();
                autoSave();
            }
        });
        container.appendChild(btn);
    });

    // Keep arrangement view in sync
    if (arrangementView) arrangementView.updatePatterns(patterns);
}

/** After switching patterns, rebuild everything to reflect the new current pattern. */
function switchToCurrentPattern() {
    const pat = sequencer.getPattern();
    const count = pat.steps;
    document.getElementById('step-count-select').value = count;
    if (transport) transport.setStepCount(count);
    buildStepGrid(count);
    // Resize and sync piano rolls
    for (const name in pianoRolls) pianoRolls[name].setSteps(count);
    for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].setSteps(count);
    syncPianoRollsFromSequencer();
    // Resize and sync automation lanes
    for (const track in autoLanes) {
        for (const param in autoLanes[track]) autoLanes[track][param].setSteps(count);
    }
    syncAutoLanesFromSequencer();
    refreshPatternSlots();
}

// ── Piano Rolls ──────────────────────────────────────────────

function initPianoRolls() {
    const steps = sequencer.getPattern().steps;
    const cs = getComputedStyle(document.documentElement);
    const trioColor   = cs.getPropertyValue('--trio-color').trim()   || '#00d4aa';
    const singerColor = cs.getPropertyValue('--singer-color').trim() || '#ff8844';
    const chordsColor = cs.getPropertyValue('--chords-color').trim() || '#4488ff';

    // ── Trio: 13 pitch rows (0-12), maps to x: value/12 ──
    pianoRolls.trio = new PianoRoll({
        container: document.getElementById('trio-roll-wrap'),
        rows: trioRows(),
        steps,
        color: trioColor,
        onChange(step, value) {
            if (value != null) {
                const existing = sequencer.getStepData('trio', step);
                const timbre = existing?.timbre ?? 0.5;
                sequencer.setStepData('trio', step, { pitch: value / 12, timbre });
            } else {
                sequencer.setStepData('trio', step, null);
            }
            syncStepGridCell('trio', step);
            autoSave();
        }
    });

    // ── Singer: MIDI 26-86, we show a subset (2-octave window around middle) ──
    pianoRolls.singer = new PianoRoll({
        container: document.getElementById('singer-roll-wrap'),
        rows: midiRows(36, 84),  // C2 to C6 — covers most useful range
        steps,
        color: singerColor,
        onChange(step, value) {
            if (value != null) {
                sequencer.setStepData('singer', step, { pitch: value });
            } else {
                sequencer.setStepData('singer', step, null);
            }
            syncStepGridCell('singer', step);
            autoSave();
        }
    });

    // ── Chords: one row per chord name ──
    pianoRolls.chords = new PianoRoll({
        container: document.getElementById('chords-roll-wrap'),
        rows: chordRows(CHORDS),
        steps,
        color: chordsColor,
        onChange(step, value) {
            if (value != null) {
                sequencer.setStepData('chords', step, { chordIndex: value });
            } else {
                sequencer.setStepData('chords', step, null);
            }
            syncStepGridCell('chords', step);
            autoSave();
        }
    });

    // Load any existing pattern data into the rolls
    syncPianoRollsFromSequencer();
}

/**
 * Read current sequencer pattern data into the piano rolls.
 * Call after pattern load / clear / import.
 */
function syncPianoRollsFromSequencer() {
    if (!sequencer) return;
    const pat = sequencer.getPattern();

    // Trio: step data has {pitch: 0-1, timbre}, roll stores 0-12 integer
    if (pianoRolls.trio) {
        const arr = pat.tracks.trio.map(d => {
            if (d == null) return null;
            return Math.round(d.pitch * 12);
        });
        pianoRolls.trio.loadPattern(arr);
    }

    // Singer: step data has {pitch: MIDI}, roll stores raw MIDI
    if (pianoRolls.singer) {
        const arr = pat.tracks.singer.map(d => d?.pitch ?? null);
        pianoRolls.singer.loadPattern(arr);
    }

    // Chords: step data has {chordIndex: N}, roll stores the index
    if (pianoRolls.chords) {
        const arr = pat.tracks.chords.map(d => d?.chordIndex ?? null);
        pianoRolls.chords.loadPattern(arr);
    }

    // Spawned tracks
    for (const trackId in spawnedPianoRolls) {
        const engineType = spawnedTracks[trackId]?.engineType;
        if (engineType) _syncSpawnedPianoRoll(trackId, engineType);
    }
}

/**
 * Sync a single step-grid cell's visual (active/inactive) after a piano roll edit.
 */
function syncStepGridCell(track, step) {
    const container = document.querySelector(`.seq-track-steps[data-track="${track}"]`);
    const cell = container?.children[step];
    if (!cell) return;
    const data = sequencer.getStepData(track, step);
    cell.classList.toggle('active', data != null);
}

// ── Piano Rolls & Automation for Spawned Tracks ──────────────

/**
 * Create a piano roll for a dynamically spawned track.
 * Returns the PianoRoll instance, or null if the engine type doesn't use one.
 */
function createSpawnedPianoRoll(trackId, engineType, container) {
    const steps = sequencer.getPattern().steps;
    const cs = getComputedStyle(document.documentElement);
    const colorMap = {
        trio: cs.getPropertyValue('--trio-color').trim() || '#00d4aa',
        singer: cs.getPropertyValue('--singer-color').trim() || '#ff8844',
        chords: cs.getPropertyValue('--chords-color').trim() || '#4488ff',
    };
    const color = colorMap[engineType];
    if (!color) return null; // gesture, poke don't get piano rolls

    let rows, onChange;
    switch (engineType) {
        case 'trio':
            rows = trioRows();
            onChange = (step, value) => {
                if (value != null) {
                    const existing = sequencer.getStepData(trackId, step);
                    const timbre = existing?.timbre ?? 0.5;
                    sequencer.setStepData(trackId, step, { pitch: value / 12, timbre });
                } else {
                    sequencer.setStepData(trackId, step, null);
                }
                syncStepGridCell(trackId, step);
                autoSave();
            };
            break;
        case 'singer':
            rows = midiRows(36, 84);
            onChange = (step, value) => {
                if (value != null) {
                    sequencer.setStepData(trackId, step, { pitch: value });
                } else {
                    sequencer.setStepData(trackId, step, null);
                }
                syncStepGridCell(trackId, step);
                autoSave();
            };
            break;
        case 'chords':
            rows = chordRows(CHORDS);
            onChange = (step, value) => {
                if (value != null) {
                    sequencer.setStepData(trackId, step, { chordIndex: value });
                } else {
                    sequencer.setStepData(trackId, step, null);
                }
                syncStepGridCell(trackId, step);
                autoSave();
            };
            break;
        default:
            return null;
    }

    const roll = new PianoRoll({ container, rows, steps, color, onChange });
    spawnedPianoRolls[trackId] = roll;
    _syncSpawnedPianoRoll(trackId, engineType);
    return roll;
}

/**
 * Create automation lanes for a dynamically spawned track.
 * Returns object of {param: AutomationLane}, or empty object if none apply.
 */
function createSpawnedAutoLanes(trackId, engineType, container) {
    const steps = sequencer.getPattern().steps;
    const cs = getComputedStyle(document.documentElement);
    const colorMap = {
        trio: cs.getPropertyValue('--trio-color').trim() || '#00d4aa',
        singer: cs.getPropertyValue('--singer-color').trim() || '#ff8844',
        chords: cs.getPropertyValue('--chords-color').trim() || '#4488ff',
        gesture: cs.getPropertyValue('--gesture-color').trim() || '#dd44ff',
    };
    const color = colorMap[engineType];

    const laneDefs = {
        trio:    [{ param: 'timbre', label: 'Timbre', min: 0, max: 1, defaultValue: 0.5 }],
        singer:  [
            { param: 'shape', label: 'Shape', min: 0.1, max: 0.9, defaultValue: 0.4 },
            { param: 'aspiration', label: 'Aspir.', min: 0, max: 1, defaultValue: 0.03 },
            { param: 'velum', label: 'Velum', min: 0, max: 4, defaultValue: 0 },
        ],
        chords:  [{ param: 'base', label: 'Base', min: 36, max: 84, defaultValue: 63 }],
        gesture: [{ param: 'tempo', label: 'Tempo', min: 40, max: 200, defaultValue: 100 }],
    };

    const defs = laneDefs[engineType];
    if (!defs || !color) return {};

    const lanes = {};
    for (const def of defs) {
        const wrap = document.createElement('div');
        wrap.className = 'automation-lane-wrap';
        container.appendChild(wrap);

        const lane = new AutomationLane({
            container: wrap,
            steps,
            label: def.label,
            color,
            min: def.min,
            max: def.max,
            defaultValue: def.defaultValue,
            onChange(stepValues) {
                sequencer.setAutomation(trackId, def.param, lane.getBreakpoints());
                autoSave();
            }
        });

        lanes[def.param] = lane;

        // Load existing breakpoints
        const bps = sequencer.getAutomation(trackId, def.param);
        lane.loadBreakpoints(bps);
    }

    spawnedAutoLanes[trackId] = lanes;
    // Also register in autoLanes so transport loop dispatches them
    autoLanes[trackId] = lanes;
    return lanes;
}

/** Sync a spawned track's piano roll from sequencer data. */
function _syncSpawnedPianoRoll(trackId, engineType) {
    const roll = spawnedPianoRolls[trackId];
    if (!roll) return;
    const pat = sequencer.getPattern();
    const trackData = pat.tracks[trackId];
    if (!trackData) return;

    switch (engineType) {
        case 'trio': {
            const arr = trackData.map(d => d == null ? null : Math.round(d.pitch * 12));
            roll.loadPattern(arr);
            break;
        }
        case 'singer': {
            const arr = trackData.map(d => d?.pitch ?? null);
            roll.loadPattern(arr);
            break;
        }
        case 'chords': {
            const arr = trackData.map(d => d?.chordIndex ?? null);
            roll.loadPattern(arr);
            break;
        }
    }
}

/** Remove piano roll and automation lanes for a spawned track. */
function cleanupSpawnedEditors(trackId) {
    delete spawnedPianoRolls[trackId];
    delete spawnedAutoLanes[trackId];
    delete autoLanes[trackId];
}

// ── Gesture Melody Editor ────────────────────────────────────

function initGestureMelodyEditor() {
    const cs = getComputedStyle(document.documentElement);
    const gestureColor = cs.getPropertyValue('--gesture-color').trim() || '#dd44ff';
    const wrap = document.getElementById('gesture-melody-wrap');
    if (!wrap) return;

    gestureMelodyEditor = new GestureMelodyEditor({
        container: wrap,
        melody: modules.gesture?.getMelody() ?? DEFAULT_MELODY,
        color: gestureColor,
        onChange(melody) {
            if (modules.gesture) modules.gesture.setMelody(melody);
            autoSave();
        }
    });

    // Toolbar: Add Note
    document.getElementById('btn-gesture-add-note')?.addEventListener('click', () => {
        const durIdx = +document.getElementById('gesture-dur-select').value;
        const bhvr = +document.getElementById('gesture-bhvr-select').value;
        const dur = DURATION_PRESETS[durIdx] ?? DURATION_PRESETS[1];
        gestureMelodyEditor.addNote(BASE_PITCH, dur.num, dur.den, bhvr);
    });

    // Toolbar: Remove Note
    document.getElementById('btn-gesture-remove-note')?.addEventListener('click', () => {
        gestureMelodyEditor.removeLastNote();
    });

    // Toolbar: Reset to Tom's Diner
    document.getElementById('btn-gesture-reset')?.addEventListener('click', () => {
        if (modules.gesture) modules.gesture.resetMelody();
        gestureMelodyEditor.loadMelody(DEFAULT_MELODY);
        autoSave();
    });

    // Toolbar: Duration change for selected note
    document.getElementById('gesture-dur-select')?.addEventListener('change', (e) => {
        const durIdx = +e.target.value;
        const dur = DURATION_PRESETS[durIdx] ?? DURATION_PRESETS[1];
        gestureMelodyEditor.setSelectedDuration(dur.num, dur.den);
    });

    // Toolbar: Behavior change for selected note
    document.getElementById('gesture-bhvr-select')?.addEventListener('change', (e) => {
        const bhvr = +e.target.value;
        gestureMelodyEditor.setSelectedBehavior(bhvr);
    });
}

// ── Automation Lanes ─────────────────────────────────────────

/** Automation lane configs: {containerId, track, param, label, color, min, max, default} */
const AUTO_LANE_CONFIGS = [
    { containerId: 'trio-auto-timbre',       track: 'trio',    param: 'timbre',      label: 'Timbre',  color: '#00d4aa', min: 0, max: 1, defaultValue: 0.5 },
    { containerId: 'trio-auto-pitch',        track: 'trio',    param: 'pitch',       label: 'Pitch',   color: '#00d4aa', min: 0, max: 1, defaultValue: 0.5 },
    { containerId: 'singer-auto-shape',      track: 'singer',  param: 'shape',       label: 'Shape',   color: '#ff8844', min: 0.1, max: 0.9, defaultValue: 0.4 },
    { containerId: 'singer-auto-aspiration', track: 'singer',  param: 'aspiration',  label: 'Aspir.',  color: '#ff8844', min: 0, max: 1, defaultValue: 0.03 },
    { containerId: 'singer-auto-velum',      track: 'singer',  param: 'velum',       label: 'Velum',   color: '#ff8844', min: 0, max: 4, defaultValue: 0 },
    { containerId: 'singer-auto-noisefloor', track: 'singer',  param: 'noise_floor', label: 'Noise',   color: '#ff8844', min: 0, max: 1, defaultValue: 0.01 },
    { containerId: 'singer-auto-length',     track: 'singer',  param: 'length',      label: 'Length',  color: '#ff8844', min: 8, max: 25, defaultValue: 13 },
    { containerId: 'chords-auto-base',       track: 'chords',  param: 'base',        label: 'Base',    color: '#4488ff', min: 36, max: 84, defaultValue: 63 },
    { containerId: 'gesture-auto-tempo',     track: 'gesture', param: 'tempo',       label: 'Tempo',   color: '#dd44ff', min: 40, max: 200, defaultValue: 100 },
];

function initAutomationLanes() {
    const steps = sequencer.getPattern().steps;

    for (const cfg of AUTO_LANE_CONFIGS) {
        const container = document.getElementById(cfg.containerId);
        if (!container) continue;

        const lane = new AutomationLane({
            container,
            steps,
            label: cfg.label,
            color: cfg.color,
            min: cfg.min,
            max: cfg.max,
            defaultValue: cfg.defaultValue,
            onChange(stepValues) {
                // Save breakpoints back to sequencer
                sequencer.setAutomation(cfg.track, cfg.param, lane.getBreakpoints());
                autoSave();
            }
        });

        if (!autoLanes[cfg.track]) autoLanes[cfg.track] = {};
        autoLanes[cfg.track][cfg.param] = lane;
    }

    // Clear buttons
    document.getElementById('btn-clear-auto-trio')?.addEventListener('click', () => {
        clearAutoLanesForTrack('trio');
    });
    document.getElementById('btn-clear-auto-singer')?.addEventListener('click', () => {
        clearAutoLanesForTrack('singer');
    });
    document.getElementById('btn-clear-auto-chords')?.addEventListener('click', () => {
        clearAutoLanesForTrack('chords');
    });
    document.getElementById('btn-clear-auto-gesture')?.addEventListener('click', () => {
        clearAutoLanesForTrack('gesture');
    });

    syncAutoLanesFromSequencer();
}

function clearAutoLanesForTrack(track) {
    sequencer.clearTrackAutomation(track);
    if (autoLanes[track]) {
        for (const param in autoLanes[track]) {
            autoLanes[track][param].clear();
        }
    }
    autoSave();
}

/** Load automation breakpoints from sequencer into lane UIs. */
function syncAutoLanesFromSequencer() {
    for (const track in autoLanes) {
        for (const param in autoLanes[track]) {
            const bps = sequencer.getAutomation(track, param);
            autoLanes[track][param].loadBreakpoints(bps);
        }
    }
}

/**
 * Send an automation value to the appropriate engine.
 * Maps param names to the correct postMessage format.
 */
function dispatchAutomation(track, param, value) {
    // Check original modules first, then spawned tracks
    let node = modules[track]?.node;
    if (!node && spawnedTracks[track]) {
        node = spawnedTracks[track].node;
    }
    if (!node) return;

    // Determine engine type (original tracks use track name, spawned tracks look up type)
    const engineType = spawnedTracks[track]?.engineType ?? track;

    switch (engineType) {
        case 'trio':
            if (param === 'timbre') {
                // Timbre maps to the Y axis of the move message
                // Applied when step executes via sequencer
            }
            if (param === 'pitch') {
                // Per-step pitch automation: send move with current pitch value
                node.port.postMessage({ type: 'move', x: value, y: 0.5 });
            }
            break;
        case 'singer':
            if (param === 'shape')       node.port.postMessage({ type: 'shape', data: value });
            if (param === 'aspiration')  node.port.postMessage({ type: 'aspiration', data: value });
            if (param === 'velum')       node.port.postMessage({ type: 'velum', data: value });
            if (param === 'noise_floor') node.port.postMessage({ type: 'noise_floor', data: value });
            if (param === 'length')      node.port.postMessage({ type: 'length', data: value });
            break;
        case 'chords':
            // Base note automation is applied when chord steps execute
            break;
        case 'gesture':
            if (param === 'tempo') node.port.postMessage({ type: 'tempo', data: Math.round(value) });
            break;
    }
}

// ── Project save/load ────────────────────────────────────────

function initProject() {
    project = new Project();

    // Try to load autosave
    const saved = project.loadAutoSave();
    if (saved) {
        applyProjectData(saved);
        console.log('[fruityboofs] Restored autosave');
    }

    // Project name
    document.getElementById('project-name').addEventListener('input', (e) => {
        project.setName(e.target.value);
        autoSave();
    });

    // Save/Load dialog
    document.getElementById('btn-save').addEventListener('click', openSaveDialog);
    document.getElementById('btn-load').addEventListener('click', openLoadDialog);
    document.getElementById('btn-export').addEventListener('click', () => {
        syncProjectState();
        project.exportToFile();
    });
    document.getElementById('btn-import').addEventListener('click', async () => {
        try {
            const data = await project.importFromFile();
            applyProjectData(data);
        } catch (err) {
            console.error('[fruityboofs] Import failed:', err);
        }
    });

    // Dialog buttons
    document.getElementById('btn-save-slot').addEventListener('click', saveToSlot);
    document.getElementById('btn-load-slot').addEventListener('click', loadFromSlot);
    document.getElementById('btn-delete-slot').addEventListener('click', deleteSlot);
    document.getElementById('btn-dialog-cancel').addEventListener('click', closeDialog);
    document.querySelector('.dialog-backdrop')?.addEventListener('click', closeDialog);
}

function syncProjectState() {
    if (!project || !sequencer || !transport) return;
    project.setBPM(+document.getElementById('bpm-input').value);
    project.setMasterVolume(+document.getElementById('master-volume').value);
    project.setName(document.getElementById('project-name').value);

    // Sync channel volumes/mutes (original + dynamic)
    const allNames = [...TRACK_NAMES, ...Object.keys(spawnedTracks)];
    for (const name of allNames) {
        const ch = mixer?.channels[name];
        if (ch) {
            project.setChannelVolume(name, ch.volume);
            project.setChannelMute(name, ch.muted);
        }
    }

    // Sync pattern data (all patterns + dynamic track metadata)
    const seqData = sequencer.toJSONAll();
    project.setPatterns(seqData.patterns);
    project.setCurrentPatternIndex(seqData.currentIndex);
    project.data.dynamicTracks = seqData.dynamicTracks;

    // Sync gesture melody
    if (modules.gesture) {
        project.data.gestureMelody = modules.gesture.getMelody();
    }

    // Sync arrangement
    if (arrangementView) {
        project.data.arrangement = arrangementView.getArrangement();
    }
}

function applyProjectData(data) {
    if (!data) return;

    // BPM
    if (data.bpm) {
        document.getElementById('bpm-input').value = data.bpm;
        if (transport) transport.setBPM(data.bpm);
    }

    // Master volume
    if (data.masterVolume != null) {
        document.getElementById('master-volume').value = data.masterVolume;
        if (mixer) mixer.setMasterVolume(data.masterVolume);
    }

    // Project name
    if (data.name) {
        document.getElementById('project-name').value = data.name;
    }

    // Channel volumes & mutes
    for (const name of TRACK_NAMES) {
        if (data.channelVolumes?.[name] != null && mixer) {
            mixer.setChannelVolume(name, data.channelVolumes[name]);
            const slider = document.querySelector(
                `.vol-slider[data-module="${name}"]`
            );
            if (slider) slider.value = data.channelVolumes[name];
        }
        if (data.channelMutes?.[name] && mixer) {
            // If was muted, mute it
            if (!mixer.isMuted(name)) mixer.toggleMute(name);
            const btn = document.querySelector(
                `.btn-mute[data-module="${name}"]`
            );
            if (btn) btn.classList.add('muted');
        }
    }

    // Patterns
    if (data.patterns?.length > 0) {
        // Multi-pattern load
        sequencer.fromJSONAll({
            patterns: data.patterns,
            currentIndex: data.currentPatternIndex ?? 0,
        });
        switchToCurrentPattern();
    }

    // Gesture melody
    if (data.gestureMelody?.length > 0) {
        if (modules.gesture) modules.gesture.setMelody(data.gestureMelody);
        if (gestureMelodyEditor) gestureMelodyEditor.loadMelody(data.gestureMelody);
    }

    // Restore dynamic tracks (async, fire-and-forget)
    if (data.dynamicTracks?.length > 0 && trackSpawner) {
        _restoreDynamicTracks(data);
    }

    // Restore arrangement
    if (data.arrangement && arrangementView) {
        arrangementView.setArrangement(data.arrangement);
    }
}

async function _restoreDynamicTracks(data) {
    // Remove all existing spawned tracks first
    for (const trackId of Object.keys(spawnedTracks)) {
        removeSpawnedTrack(trackId);
    }

    // Spawn each saved dynamic track
    for (const dt of data.dynamicTracks) {
        try {
            const result = await trackSpawner.spawn(dt.engineType);
            // The trackSpawner generates new IDs, but we need the original ID
            // to match saved pattern data. Re-map if needed.
            const newId = result.trackId;
            const oldId = dt.trackId;

            spawnedTracks[newId] = result;
            sequencer.addDynamicTrack(newId, dt.engineType, result.node);
            _buildDynamicTrackRow(newId, dt.engineType);
            _buildStepGridForTrack(newId, sequencer.getPattern().steps);

            // Copy pattern data from old ID to new ID if they differ
            if (oldId !== newId) {
                for (const pat of sequencer.getPatterns()) {
                    if (pat.tracks[oldId]) {
                        pat.tracks[newId] = pat.tracks[oldId];
                        delete pat.tracks[oldId];
                    }
                    if (pat.automation?.[oldId]) {
                        pat.automation[newId] = pat.automation[oldId];
                        delete pat.automation[oldId];
                    }
                }
            }

            // Restore volume and mute
            if (data.channelVolumes?.[oldId] != null && mixer) {
                mixer.setChannelVolume(newId, data.channelVolumes[oldId]);
                const slider = document.querySelector(`.vol-slider[data-module="${newId}"]`);
                if (slider) slider.value = data.channelVolumes[oldId];
            }
            if (data.channelMutes?.[oldId] && mixer) {
                if (!mixer.isMuted(newId)) mixer.toggleMute(newId);
                const btn = document.querySelector(`.btn-mute[data-module="${newId}"]`);
                if (btn) btn.classList.add('muted');
            }

            // Rebuild step grid to show restored data
            _buildStepGridForTrack(newId, sequencer.getPattern().steps);

            if (result.isAlwaysOn) {
                const muteBtn = document.querySelector(`.btn-mute[data-module="${newId}"]`);
                if (muteBtn) muteBtn.classList.add('muted');
            }
        } catch (err) {
            console.error(`[fruityboofs] Failed to restore track ${dt.trackId}:`, err);
        }
    }
}

function autoSave() {
    if (!project) return;
    syncProjectState();
    project.autoSave();
    pushUndoState();
}

// ── Save/Load Dialog ─────────────────────────────────────────

let selectedSlot = null;

function openSaveDialog() {
    syncProjectState();
    const name = project.getName().replace(/\s+/g, '-').toLowerCase();
    document.getElementById('save-slot-name').value = name;
    document.getElementById('save-dialog-title').textContent = 'Save Project';
    refreshSlotList();
    document.getElementById('save-dialog').classList.remove('hidden');
}

function openLoadDialog() {
    document.getElementById('save-dialog-title').textContent = 'Load Project';
    document.getElementById('save-slot-name').value = '';
    refreshSlotList();
    document.getElementById('save-dialog').classList.remove('hidden');
}

function closeDialog() {
    document.getElementById('save-dialog').classList.add('hidden');
    selectedSlot = null;
}

function refreshSlotList() {
    const list = document.getElementById('save-slots-list');
    list.innerHTML = '';
    selectedSlot = null;
    const slots = project.listLocalStorageSlots();
    for (const slot of slots) {
        const li = document.createElement('li');
        li.textContent = slot;
        li.addEventListener('click', () => {
            list.querySelectorAll('li').forEach(el => el.classList.remove('selected'));
            li.classList.add('selected');
            selectedSlot = slot;
            document.getElementById('save-slot-name').value = slot;
        });
        list.appendChild(li);
    }
}

function saveToSlot() {
    const name = document.getElementById('save-slot-name').value.trim();
    if (!name) return;
    syncProjectState();
    project.saveToLocalStorage(name);
    refreshSlotList();
    console.log(`[fruityboofs] Saved to slot: ${name}`);
}

function loadFromSlot() {
    const name = selectedSlot || document.getElementById('save-slot-name').value.trim();
    if (!name) return;
    const data = project.loadFromLocalStorage(name);
    if (data) {
        applyProjectData(data);
        closeDialog();
        console.log(`[fruityboofs] Loaded from slot: ${name}`);
    }
}

function deleteSlot() {
    if (!selectedSlot) return;
    project.deleteFromLocalStorage(selectedSlot);
    refreshSlotList();
}

// ── MIDI ─────────────────────────────────────────────────────

function initMIDI() {
    midi = new MIDIInput();
    midi.setModuleNodes({
        trio:    modules.trio?.node,
        singer:  modules.singer?.node,
        chords:  modules.chords?.node,
        gesture: modules.gesture?.node,
        poke:    modules.poke?.node,
    });

    midi.onMIDIMessage(() => {
        const ind = document.getElementById('midi-indicator');
        ind.classList.add('active');
        clearTimeout(ind._timer);
        ind._timer = setTimeout(() => ind.classList.remove('active'), 120);
    });

    midi.init().then(() => {
        console.log('[fruityboofs] MIDI initialized, inputs:', midi.getInputs());
    }).catch(() => {
        console.log('[fruityboofs] No MIDI available');
    });
}

// ── Instrument tabs ──────────────────────────────────────────

function setupInstrumentTabs() {
    const tabs = document.querySelectorAll('.inst-tab');
    const panels = document.querySelectorAll('.inst-panel');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const inst = tab.dataset.instrument;

            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            panels.forEach(p => p.classList.remove('active'));
            document.getElementById(`panel-${inst}`)?.classList.add('active');

            // Also set MIDI target to selected instrument
            if (midi) midi.setTarget(inst);
        });
    });
}

// ── Master controls ──────────────────────────────────────────

function setupMasterControls() {
    document.getElementById('master-volume').addEventListener('input', (e) => {
        if (mixer) mixer.setMasterVolume(+e.target.value);
        autoSave();
    });
}

// ── VU Meters ────────────────────────────────────────────────

function startVuMeters() {
    function tick() {
        if (mixer) {
            // Original tracks
            for (const name of TRACK_NAMES) {
                const el = document.querySelector(`.vu-meter[data-channel="${name}"] .vu-fill`);
                if (!el) continue;
                const level = mixer.getChannelLevel(name);
                const pct = Math.min(level * 100 * 2, 100);
                el.style.height = `${pct}%`;
            }
            // Dynamic tracks
            for (const trackId in spawnedTracks) {
                const el = document.querySelector(`.vu-meter[data-channel="${trackId}"] .vu-fill`);
                if (!el) continue;
                const level = mixer.getChannelLevel(trackId);
                const pct = Math.min(level * 100 * 2, 100);
                el.style.height = `${pct}%`;
            }
        }
        requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
}

// ── Instrument Panel Sharing ─────────────────────────────────

/**
 * Select which track a parent instrument panel controls.
 * @param {string} engineType - 'trio','singer','chords','gesture','poke'
 * @param {string|null} trackId - spawned track ID, or null for original
 */
function selectPanelTarget(engineType, trackId) {
    activeTrackTarget[engineType] = trackId;
    const node = trackId ? spawnedTracks[trackId]?.node : modules[engineType]?.node;
    if (!node) return;

    // Rewire the module's node reference so panel controls affect the targeted track
    // We store the original node and swap back when deselected
    if (!modules[engineType]._originalNode) {
        modules[engineType]._originalNode = modules[engineType].node;
    }
    if (trackId) {
        modules[engineType].node = node;
    } else {
        modules[engineType].node = modules[engineType]._originalNode;
    }

    // Update MIDI routing to point at this node
    if (midi) {
        const nodeMap = {};
        for (const name of TRACK_NAMES) {
            const tgt = activeTrackTarget[name];
            if (tgt && spawnedTracks[tgt]) {
                nodeMap[name] = spawnedTracks[tgt].node;
            } else {
                nodeMap[name] = modules[name]?._originalNode ?? modules[name]?.node;
            }
        }
        midi.setModuleNodes(nodeMap);
    }

    // Update the panel header to show which track is targeted
    const panelEl = document.getElementById(`panel-${engineType}`);
    let badge = panelEl?.querySelector('.panel-target-badge');
    if (!badge && panelEl) {
        badge = document.createElement('span');
        badge.className = 'panel-target-badge';
        panelEl.insertBefore(badge, panelEl.firstChild);
    }
    if (badge) {
        if (trackId) {
            const info = spawnedTracks[trackId];
            const count = Object.values(spawnedTracks)
                .filter(t => t.engineType === engineType)
                .indexOf(info) + 1;
            badge.textContent = `Controlling: ${ENGINE_DISPLAY[engineType]} ${count}`;
            badge.style.display = 'block';
        } else {
            badge.textContent = `Controlling: ${ENGINE_DISPLAY[engineType]} (original)`;
            badge.style.display = 'block';
        }
    }

    // Highlight the active track in the sequencer grid
    document.querySelectorAll('.seq-track.panel-focused').forEach(el =>
        el.classList.remove('panel-focused')
    );
    if (trackId) {
        document.getElementById(`seq-track-${trackId}`)?.classList.add('panel-focused');
    }
}

// ── Track Spawner ────────────────────────────────────────────

/** Display name mapping for engine types */
const ENGINE_DISPLAY = {
    trio: 'Trio', singer: 'Singer', chords: 'Chords',
    gesture: 'Gesture', poke: 'Poke',
};

function initTrackSpawner() {
    trackSpawner = new TrackSpawner(audioContext, mixer);
    // Mark all 5 original engine worklets as already registered
    trackSpawner.markRegistered(TRACK_NAMES);

    // Toggle add-track menu
    const btn = document.getElementById('btn-add-track');
    const menu = document.getElementById('add-track-menu');
    btn?.addEventListener('click', () => {
        menu.classList.toggle('hidden');
    });

    // Close menu on outside click
    document.addEventListener('click', (e) => {
        if (!btn?.contains(e.target) && !menu?.contains(e.target)) {
            menu?.classList.add('hidden');
        }
    });

    // Engine option buttons
    document.querySelectorAll('.add-track-option').forEach(optBtn => {
        optBtn.addEventListener('click', async () => {
            const engineType = optBtn.dataset.engine;
            menu.classList.add('hidden');
            await spawnTrack(engineType);
        });
    });
}

/**
 * Spawn a new track of the given engine type.
 * Creates AudioWorkletNode, mixer channel, sequencer track, and DOM row.
 */
async function spawnTrack(engineType) {
    if (!trackSpawner) return;

    const result = await trackSpawner.spawn(engineType);
    const { trackId, node, engineType: type, isAlwaysOn } = result;
    spawnedTracks[trackId] = result;

    // Register with sequencer
    sequencer.addDynamicTrack(trackId, type, node);

    // Build DOM row
    _buildDynamicTrackRow(trackId, type);

    // Build step grid for this track
    _buildStepGridForTrack(trackId, sequencer.getPattern().steps);

    // If always-on: suppress when transport stopped, unsuppress when playing
    if (isAlwaysOn) {
        if (transport?.isPlaying()) {
            mixer.unsuppressChannel(trackId);
        } else {
            mixer.suppressChannel(trackId);
        }
        const muteBtn = document.querySelector(`.btn-mute[data-module="${trackId}"]`);
        if (muteBtn) muteBtn.classList.add('muted');
    }

    autoSave();
    console.log(`[fruityboofs] Spawned track: ${trackId} (${type})`);
    return trackId;
}

/**
 * Build a sequencer grid row for a dynamically spawned track.
 */
function _buildDynamicTrackRow(trackId, engineType) {
    const container = document.getElementById('dynamic-tracks');
    if (!container) return;

    // Count how many tracks of this type exist to make a display name
    const typeCount = Object.values(spawnedTracks)
        .filter(t => t.engineType === engineType).length;
    const displayName = `${ENGINE_DISPLAY[engineType]} ${typeCount}`;

    const trackDiv = document.createElement('div');
    trackDiv.className = `seq-track dynamic-track`;
    trackDiv.dataset.track = trackId;
    trackDiv.dataset.engine = engineType;
    trackDiv.id = `seq-track-${trackId}`;

    // Label area
    const label = document.createElement('div');
    label.className = 'seq-track-label';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'track-name track-name-clickable';
    nameSpan.textContent = displayName;
    nameSpan.title = 'Click to control this track with the instrument panel';
    nameSpan.addEventListener('click', () => {
        const currentTarget = activeTrackTarget[engineType];
        if (currentTarget === trackId) {
            // Deselect: go back to original
            selectPanelTarget(engineType, null);
        } else {
            selectPanelTarget(engineType, trackId);
            // Also switch to that engine's tab
            selectTab(engineType);
        }
    });

    const vuMeter = document.createElement('div');
    vuMeter.className = 'vu-meter';
    vuMeter.dataset.channel = trackId;
    const vuFill = document.createElement('div');
    vuFill.className = 'vu-fill';
    vuMeter.appendChild(vuFill);

    const muteBtn = document.createElement('button');
    muteBtn.className = 'btn-mute';
    muteBtn.dataset.module = trackId;
    muteBtn.textContent = 'M';
    muteBtn.addEventListener('click', () => {
        if (!mixer) return;
        const muted = mixer.toggleMute(trackId);
        muteBtn.classList.toggle('muted', muted);
        autoSave();
    });

    const soloBtn = document.createElement('button');
    soloBtn.className = 'btn-solo';
    soloBtn.dataset.module = trackId;
    soloBtn.textContent = 'S';
    soloBtn.addEventListener('click', () => {
        if (!mixer) return;
        const isSoloed = soloBtn.classList.toggle('soloed');
        const allNames = [...TRACK_NAMES, ...Object.keys(spawnedTracks)];
        for (const name of allNames) {
            if (isSoloed) {
                if (name !== trackId && !mixer.isMuted(name)) mixer.toggleMute(name);
                if (name === trackId && mixer.isMuted(name)) mixer.toggleMute(name);
            } else {
                if (mixer.isMuted(name)) mixer.toggleMute(name);
            }
            const mb = document.querySelector(`.btn-mute[data-module="${name}"]`);
            if (mb) mb.classList.toggle('muted', mixer.isMuted(name));
        }
    });

    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.className = 'vol-slider';
    volSlider.dataset.module = trackId;
    volSlider.min = '0';
    volSlider.max = '1';
    volSlider.step = '0.01';
    volSlider.value = '0.8';
    volSlider.addEventListener('input', (e) => {
        if (mixer) mixer.setChannelVolume(trackId, +e.target.value);
        autoSave();
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-remove-track';
    removeBtn.textContent = 'X';
    removeBtn.title = 'Remove this track';
    removeBtn.addEventListener('click', () => {
        removeSpawnedTrack(trackId);
    });

    label.append(nameSpan, vuMeter, muteBtn, soloBtn, volSlider, removeBtn);

    // Steps area
    const stepsDiv = document.createElement('div');
    stepsDiv.className = 'seq-track-steps';
    stepsDiv.dataset.track = trackId;

    trackDiv.append(label, stepsDiv);

    // Piano roll container for this track (trio, singer, chords only)
    const rollWrap = document.createElement('div');
    rollWrap.className = 'piano-roll-wrap spawned-roll-wrap';
    rollWrap.id = `spawned-roll-${trackId}`;
    rollWrap.style.display = 'none'; // collapsed by default

    // Toggle button to expand/collapse piano roll
    const rollToggle = document.createElement('button');
    rollToggle.className = 'btn-toggle-roll';
    rollToggle.textContent = '\u25BC'; // down arrow
    rollToggle.title = 'Toggle piano roll';
    rollToggle.addEventListener('click', () => {
        const visible = rollWrap.style.display !== 'none';
        rollWrap.style.display = visible ? 'none' : 'block';
        rollToggle.textContent = visible ? '\u25BC' : '\u25B2';
    });

    // Automation container
    const autoSection = document.createElement('div');
    autoSection.className = 'automation-section spawned-auto-section';
    autoSection.id = `spawned-auto-${trackId}`;
    autoSection.style.display = 'none'; // collapsed by default

    const autoTitle = document.createElement('div');
    autoTitle.className = 'automation-section-title';
    autoTitle.textContent = 'Automation ';
    const clearAutoBtn = document.createElement('button');
    clearAutoBtn.textContent = 'Clear';
    clearAutoBtn.addEventListener('click', () => {
        sequencer.clearTrackAutomation(trackId);
        const lanes = spawnedAutoLanes[trackId];
        if (lanes) {
            for (const param in lanes) lanes[param].clear();
        }
        autoSave();
    });
    autoTitle.appendChild(clearAutoBtn);

    const autoToggle = document.createElement('button');
    autoToggle.className = 'btn-toggle-auto';
    autoToggle.textContent = 'Auto';
    autoToggle.title = 'Toggle automation lanes';
    autoToggle.addEventListener('click', () => {
        const visible = autoSection.style.display !== 'none';
        autoSection.style.display = visible ? 'none' : 'block';
    });

    autoSection.insertBefore(autoTitle, autoSection.firstChild);

    // Only add roll toggle & auto toggle for engine types that support them
    const rollEngines = ['trio', 'singer', 'chords'];
    const autoEngines = ['trio', 'singer', 'chords', 'gesture'];
    if (rollEngines.includes(engineType)) label.insertBefore(rollToggle, removeBtn);
    if (autoEngines.includes(engineType)) label.insertBefore(autoToggle, removeBtn);

    // Wrapper for expanded editors below the grid row
    const editorsDiv = document.createElement('div');
    editorsDiv.className = 'spawned-editors';
    editorsDiv.id = `spawned-editors-${trackId}`;
    editorsDiv.append(rollWrap, autoSection);

    trackDiv.appendChild(editorsDiv);
    container.appendChild(trackDiv);

    // Create piano roll & automation lanes after DOM is in place
    if (rollEngines.includes(engineType)) {
        createSpawnedPianoRoll(trackId, engineType, rollWrap);
    }
    if (autoEngines.includes(engineType)) {
        createSpawnedAutoLanes(trackId, engineType, autoSection);
    }
}

/**
 * Remove a spawned track: cleanup audio, sequencer data, and DOM.
 */
function removeSpawnedTrack(trackId) {
    const info = spawnedTracks[trackId];
    if (!info) return;

    // Remove from sequencer
    sequencer.removeDynamicTrack(trackId);

    // Cleanup piano rolls and automation lanes
    cleanupSpawnedEditors(trackId);

    // Destroy audio
    trackSpawner.destroy(trackId, info.node);

    // Remove from registry
    delete spawnedTracks[trackId];

    // Remove DOM row
    const row = document.getElementById(`seq-track-${trackId}`);
    if (row) row.remove();

    autoSave();
    console.log(`[fruityboofs] Removed track: ${trackId}`);
}

function setupTrackControls() {
    // Mute buttons
    document.querySelectorAll('.btn-mute').forEach(btn => {
        btn.addEventListener('click', () => {
            const mod = btn.dataset.module;
            if (!mixer) return;
            const muted = mixer.toggleMute(mod);
            btn.classList.toggle('muted', muted);
            autoSave();
        });
    });

    // Solo buttons
    document.querySelectorAll('.btn-solo').forEach(btn => {
        btn.addEventListener('click', () => {
            const mod = btn.dataset.module;
            if (!mixer) return;
            const isSoloed = btn.classList.toggle('soloed');
            // Solo: mute everything except this track (including dynamic tracks)
            const allNames = [...TRACK_NAMES, ...Object.keys(spawnedTracks)];
            for (const name of allNames) {
                if (isSoloed) {
                    if (name !== mod && !mixer.isMuted(name)) mixer.toggleMute(name);
                    if (name === mod && mixer.isMuted(name)) mixer.toggleMute(name);
                } else {
                    if (mixer.isMuted(name)) mixer.toggleMute(name);
                }
                const muteBtn = document.querySelector(`.btn-mute[data-module="${name}"]`);
                if (muteBtn) muteBtn.classList.toggle('muted', mixer.isMuted(name));
            }
        });
    });

    // Volume sliders
    document.querySelectorAll('.vol-slider').forEach(slider => {
        slider.addEventListener('input', (e) => {
            const mod = slider.dataset.module;
            if (mixer) mixer.setChannelVolume(mod, +e.target.value);
            autoSave();
        });
    });
}

// ── Keyboard shortcuts ───────────────────────────────────────

function setupKeyboard() {
    document.addEventListener('keydown', (e) => {
        // Don't intercept when typing in inputs
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

        switch (e.code) {
            case 'Space':
                e.preventDefault();
                if (transport?.isPlaying()) {
                    // Clean up arrangement playback if active
                    if (_arrPlayback) stopArrangementPlayback();
                    transport.stop();
                    document.getElementById('btn-play').classList.remove('playing');
                    clearStepHighlights();
                    for (const name in pianoRolls) pianoRolls[name].clearHighlight();
                    for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].clearHighlight();
                    for (const track in autoLanes) {
                        for (const param in autoLanes[track]) autoLanes[track][param].clearHighlight();
                    }
                } else {
                    if (mixer) {
                        mixer.unsuppressAlwaysOn(ALWAYS_ON);
                        for (const trackId in spawnedTracks) {
                            if (spawnedTracks[trackId].isAlwaysOn) mixer.unsuppressChannel(trackId);
                        }
                    }
                    transport?.play();
                    document.getElementById('btn-play').classList.add('playing');
                }
                break;
            case 'Digit1': selectTab('trio'); break;
            case 'Digit2': selectTab('singer'); break;
            case 'Digit3': selectTab('chords'); break;
            case 'Digit4': selectTab('gesture'); break;
            case 'Digit5': selectTab('poke'); break;
            case 'KeyS':
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    syncProjectState();
                    project?.autoSave();
                    console.log('[fruityboofs] Quick-saved');
                }
                break;
            case 'KeyZ':
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    if (e.shiftKey) {
                        performRedo();
                    } else {
                        performUndo();
                    }
                }
                break;
            case 'KeyY':
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    performRedo();
                }
                break;
        }
    });
}

function selectTab(instrument) {
    document.querySelector(`.inst-tab[data-instrument="${instrument}"]`)?.click();
}

// ── Arrangement View ─────────────────────────────────────────

function initArrangement() {
    const container = document.getElementById('arrangement-container');
    if (!container) return;

    arrangementView = new ArrangementView({
        container,
        patterns: sequencer.getPatterns(),
        onChange(arr) {
            if (project) project.data.arrangement = arr;
            autoSave();
        }
    });

    document.getElementById('btn-arr-clear')?.addEventListener('click', () => {
        arrangementView.clear();
    });

    document.getElementById('btn-arr-play')?.addEventListener('click', () => {
        playArrangement();
    });
}

/** Play through the arrangement sequentially. */
let _arrPlayback = null;

function playArrangement() {
    const arr = arrangementView?.getArrangement();
    if (!arr || arr.length === 0) return;

    // Stop any existing arrangement playback
    stopArrangementPlayback();

    let clipIdx = 0;
    let repeatCount = 0;

    function playNextClip() {
        if (clipIdx >= arr.length) {
            // Arrangement complete
            stopArrangementPlayback();
            return;
        }

        const clip = arr[clipIdx];
        sequencer.switchToPattern(clip.patternIndex);
        switchToCurrentPattern();
        arrangementView.highlightClip(clipIdx);

        // Unsuppress always-on engines
        if (mixer) {
            mixer.unsuppressAlwaysOn(ALWAYS_ON);
            for (const trackId in spawnedTracks) {
                if (spawnedTracks[trackId].isAlwaysOn) mixer.unsuppressChannel(trackId);
            }
        }

        transport.play();
        document.getElementById('btn-play').classList.add('playing');
    }

    // Listen for pattern completion (when step wraps to 0)
    let lastStep = -1;
    const stepWatcher = (step) => {
        const patSteps = sequencer.getPattern().steps;
        const wrapped = step % patSteps;
        if (wrapped === 0 && lastStep > 0) {
            repeatCount++;
            const clip = arr[clipIdx];
            if (repeatCount >= clip.repeats) {
                repeatCount = 0;
                clipIdx++;
                if (clipIdx < arr.length) {
                    transport.stop();
                    setTimeout(() => playNextClip(), 50);
                } else {
                    stopArrangementPlayback();
                }
            }
        }
        lastStep = wrapped;
    };

    _arrPlayback = { stepWatcher, active: true };
    transport.clearStepCallbacks();
    transport.onStep((step, time) => {
        sequencer.executeStep(step, time);
        highlightStep(step);
        const patSteps = sequencer.getPattern().steps;
        const wrappedStep = step % patSteps;
        for (const name in pianoRolls) pianoRolls[name].highlightStep(wrappedStep);
        for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].highlightStep(wrappedStep);
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) {
                const lane = autoLanes[track][param];
                lane.highlightStep(wrappedStep);
                const vals = lane.getStepValues();
                const val = vals[wrappedStep];
                if (val != null) dispatchAutomation(track, param, val);
            }
        }
        if (_arrPlayback?.active) stepWatcher(step);
    });

    playNextClip();
}

function stopArrangementPlayback() {
    if (_arrPlayback) {
        _arrPlayback.active = false;
        _arrPlayback = null;
    }
    arrangementView?.clearHighlight();
    // Re-register the normal onStep handler
    _rebindTransportStep();
}

/** Re-bind the standard transport onStep (after arrangement playback ends). */
function _rebindTransportStep() {
    if (!transport) return;
    transport.clearStepCallbacks();
    transport.onStep((step, time) => {
        sequencer.executeStep(step, time);
        highlightStep(step);
        const patSteps = sequencer.getPattern().steps;
        const wrappedStep = step % patSteps;
        for (const name in pianoRolls) pianoRolls[name].highlightStep(wrappedStep);
        for (const trackId in spawnedPianoRolls) spawnedPianoRolls[trackId].highlightStep(wrappedStep);
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) {
                const lane = autoLanes[track][param];
                lane.highlightStep(wrappedStep);
                const vals = lane.getStepValues();
                const val = vals[wrappedStep];
                if (val != null) dispatchAutomation(track, param, val);
            }
        }
    });
}

// ── Visualizer ───────────────────────────────────────────────

function initVisualizer() {
    const container = document.getElementById('visualizer-container');
    if (!container || !mixer) return;

    visualizer = new Visualizer({
        analyser: mixer.masterAnalyser,
        container,
        mode: 'waveform',
    });
    visualizer.start();

    // Mode toggle button
    document.getElementById('btn-viz-mode')?.addEventListener('click', () => {
        const newMode = visualizer.mode === 'waveform' ? 'spectrum' : 'waveform';
        visualizer.setMode(newMode);
        const btn = document.getElementById('btn-viz-mode');
        if (btn) btn.textContent = newMode === 'waveform' ? 'Wave' : 'Spec';
    });
}

// ── Undo/Redo ────────────────────────────────────────────────

function initUndoManager() {
    undoManager = new UndoManager(50);
    // Push initial state
    pushUndoState();
}

/** Capture current sequencer state for undo. */
function pushUndoState() {
    if (!undoManager || !sequencer) return;
    const pat = sequencer.getPattern();
    undoManager.push({
        tracks: JSON.parse(JSON.stringify(pat.tracks)),
        automation: JSON.parse(JSON.stringify(pat.automation ?? {})),
    });
    updateUndoButtons();
}

/** Apply an undo/redo state snapshot to the sequencer. */
function applyUndoState(state) {
    if (!state || !sequencer) return;
    const pat = sequencer.getPattern();
    pat.tracks = state.tracks;
    pat.automation = state.automation;
    buildStepGrid(pat.steps);
    syncPianoRollsFromSequencer();
    syncAutoLanesFromSequencer();
    autoSave();
}

function performUndo() {
    if (!undoManager) return;
    const state = undoManager.undo();
    if (state) applyUndoState(state);
    updateUndoButtons();
}

function performRedo() {
    if (!undoManager) return;
    const state = undoManager.redo();
    if (state) applyUndoState(state);
    updateUndoButtons();
}

function updateUndoButtons() {
    const undoBtn = document.getElementById('btn-undo');
    const redoBtn = document.getElementById('btn-redo');
    if (undoBtn) undoBtn.disabled = !undoManager?.canUndo();
    if (redoBtn) redoBtn.disabled = !undoManager?.canRedo();
}

// ── Boot ─────────────────────────────────────────────────────

window.addEventListener('load', () => {
    setupMasterControls();
    setupTrackControls();
    setupInstrumentTabs();
    setupKeyboard();

    const overlay = document.getElementById('start-overlay');
    const app = document.getElementById('app');
    const startBtn = document.getElementById('btn-start');

    startBtn.addEventListener('click', async () => {
        startBtn.textContent = 'LOADING...';
        startBtn.disabled = true;
        try {
            await initAudio();
            overlay.classList.add('hidden');
            app.removeAttribute('hidden');
        } catch (err) {
            console.error('[fruityboofs] Init failed:', err);
            startBtn.textContent = 'ERROR - RETRY';
            startBtn.disabled = false;
        }
    });
});
