/**
 * app.js - Main entry point for Fruity Boofs.
 * Wires up AudioContext, mixer, synth modules, transport, sequencer,
 * project save/load, MIDI input, step grid UI, and keyboard shortcuts.
 */

import { Mixer } from './modules/mixer.js';
import { TrioModule } from './modules/trio.js';
import { SingerModule } from './modules/singer.js';
import { ChordsModule } from './modules/chords.js';
import { GestureModule } from './modules/gesture.js';
import { PokeModule } from './modules/poke.js';
import { Transport } from './modules/transport.js';
import { Sequencer, CHORDS, AUTOMATION_DEFS } from './modules/sequencer.js';
import { Project } from './modules/project.js';
import { MIDIInput } from './modules/midi-input.js';
import { PianoRoll, trioRows, midiRows, chordRows } from './modules/piano-roll.js';
import { AutomationLane } from './modules/automation-lane.js';

const AudioCtx = window.AudioContext || window.webkitAudioContext;

let audioContext = null;
let mixer = null;
let transport = null;
let sequencer = null;
let project = null;
let midi = null;

const modules = {};
const TRACK_NAMES = ['trio', 'singer', 'chords', 'gesture', 'poke'];
const pianoRolls = {};  // trio, singer, chords
const autoLanes = {};   // {track: {param: AutomationLane}}

// ── Audio init ───────────────────────────────────────────────

async function initAudio() {
    audioContext = new AudioCtx();
    mixer = new Mixer(audioContext);

    const gains = {};
    // Singer, Chords, and Gesture always produce sound from the moment
    // their WASM loads.  Start them silent; the sequencer / UI will
    // unmute them when the user actually triggers something.
    const ALWAYS_ON = ['singer', 'chords', 'gesture'];
    for (const name of TRACK_NAMES) {
        gains[name] = mixer.createChannel(name, ALWAYS_ON.includes(name) ? 0 : 0.8);
        if (ALWAYS_ON.includes(name)) {
            mixer.channels[name].volume = 0.8;   // remember desired level
            mixer.channels[name].muted = true;    // mark as muted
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
    initAutomationLanes();
    initProject();
    initMIDI();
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
        transport.play();
        document.getElementById('btn-play').classList.add('playing');
    });

    document.getElementById('btn-stop').addEventListener('click', () => {
        transport.stop();
        document.getElementById('btn-play').classList.remove('playing');
        clearStepHighlights();
        for (const name in pianoRolls) pianoRolls[name].clearHighlight();
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) autoLanes[track][param].clearHighlight();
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
}

function buildStepGrid(stepCount) {
    for (const track of TRACK_NAMES) {
        const container = document.querySelector(
            `.seq-track-steps[data-track="${track}"]`
        );
        container.innerHTML = '';
        for (let i = 0; i < stepCount; i++) {
            const cell = document.createElement('div');
            cell.className = 'seq-step';
            cell.dataset.step = i;
            if (i % 4 === 0) cell.classList.add('beat-start');

            // Check if step already has data
            const data = sequencer.getStepData(track, i);
            if (data != null) cell.classList.add('active');

            cell.addEventListener('click', () => {
                sequencer.toggleStep(track, i);
                cell.classList.toggle('active');
                // Sync piano roll when toggling via step grid
                syncPianoRollsFromSequencer();
                autoSave();
            });

            container.appendChild(cell);
        }
    }
}

function rebuildStepGrid(count) {
    // Create a new pattern with the right size, preserving data where possible
    const old = sequencer.getPattern();
    const fresh = sequencer.createPattern(old.name, count);
    for (const track of TRACK_NAMES) {
        for (let i = 0; i < count && i < old.steps; i++) {
            fresh.tracks[track][i] = old.tracks[track][i];
        }
    }
    sequencer.setPattern(fresh);
    buildStepGrid(count);
    // Resize piano rolls
    for (const name in pianoRolls) pianoRolls[name].setSteps(count);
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
    for (const track of TRACK_NAMES) {
        const container = document.querySelector(
            `.seq-track-steps[data-track="${track}"]`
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

// ── Automation Lanes ─────────────────────────────────────────

/** Automation lane configs: {containerId, track, param, label, color, min, max, default} */
const AUTO_LANE_CONFIGS = [
    { containerId: 'trio-auto-timbre',       track: 'trio',    param: 'timbre',     label: 'Timbre',  color: '#00d4aa', min: 0, max: 1, defaultValue: 0.5 },
    { containerId: 'singer-auto-shape',      track: 'singer',  param: 'shape',      label: 'Shape',   color: '#ff8844', min: 0.1, max: 0.9, defaultValue: 0.4 },
    { containerId: 'singer-auto-aspiration', track: 'singer',  param: 'aspiration', label: 'Aspir.',  color: '#ff8844', min: 0, max: 1, defaultValue: 0.03 },
    { containerId: 'singer-auto-velum',      track: 'singer',  param: 'velum',      label: 'Velum',   color: '#ff8844', min: 0, max: 4, defaultValue: 0 },
    { containerId: 'chords-auto-base',       track: 'chords',  param: 'base',       label: 'Base',    color: '#4488ff', min: 36, max: 84, defaultValue: 63 },
    { containerId: 'gesture-auto-tempo',     track: 'gesture', param: 'tempo',      label: 'Tempo',   color: '#dd44ff', min: 40, max: 200, defaultValue: 100 },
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
    const node = modules[track]?.node;
    if (!node) return;

    switch (track) {
        case 'trio':
            if (param === 'timbre') {
                // Timbre maps to the Y axis of the move message
                // We don't send a standalone timbre message; it's
                // applied on the next step via sequencer. Instead,
                // we update the default timbre on active steps.
            }
            break;
        case 'singer':
            if (param === 'shape')      node.port.postMessage({ type: 'shape', data: value });
            if (param === 'aspiration') node.port.postMessage({ type: 'aspiration', data: value });
            if (param === 'velum')      node.port.postMessage({ type: 'velum', data: value });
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

    // Sync channel volumes/mutes
    for (const name of TRACK_NAMES) {
        const ch = mixer?.channels[name];
        if (ch) {
            project.setChannelVolume(name, ch.volume);
            project.setChannelMute(name, ch.muted);
        }
    }

    // Sync pattern data
    project.setPatterns([sequencer.toJSON()]);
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
        const pat = data.patterns[0];
        sequencer.fromJSON(pat);
        const count = sequencer.getPattern().steps;
        document.getElementById('step-count-select').value = count;
        if (transport) transport.setStepCount(count);
        buildStepGrid(count);
        // Sync piano rolls to loaded pattern
        for (const name in pianoRolls) pianoRolls[name].setSteps(count);
        syncPianoRollsFromSequencer();
        // Sync automation lanes
        for (const track in autoLanes) {
            for (const param in autoLanes[track]) autoLanes[track][param].setSteps(count);
        }
        syncAutoLanesFromSequencer();
    }
}

function autoSave() {
    if (!project) return;
    syncProjectState();
    project.autoSave();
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
            // Solo: mute everything except this track
            for (const name of TRACK_NAMES) {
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
                    transport.stop();
                    document.getElementById('btn-play').classList.remove('playing');
                    clearStepHighlights();
                    for (const name in pianoRolls) pianoRolls[name].clearHighlight();
                    for (const track in autoLanes) {
                        for (const param in autoLanes[track]) autoLanes[track][param].clearHighlight();
                    }
                } else {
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
        }
    });
}

function selectTab(instrument) {
    document.querySelector(`.inst-tab[data-instrument="${instrument}"]`)?.click();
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
