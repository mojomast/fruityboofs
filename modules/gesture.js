/**
 * gesture.js - Gesture synthesis module for Fruity Boofs.
 * Plays a vocal synth performance using gesture synthesis.
 * The melody can be edited via a piano roll — notes are sent
 * to the AudioWorklet which rebuilds the gesture path in WASM.
 * Tempo slider stretches/squashes gesture timing in real-time.
 */

/**
 * Default Tom's Diner melody as gesture vertices.
 * Each: { val: absolute MIDI-ish pitch, num, den, bhvr }
 * Behaviors: 0=Step, 1=Linear, 2=GlissTiny, 3=GlissSmall,
 *            4=GlissMedium, 5=GlissLarge, 6=GlissHuge
 */
const BASE_PITCH = 66;
const DEFAULT_MELODY = [
    { val: BASE_PITCH + 0, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 2, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 3, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 7, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 0, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 2, num: 1, den: 4, bhvr: 4 },
    { val: BASE_PITCH + 3, num: 3, den: 4, bhvr: 4 },
    { val: BASE_PITCH + 7, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 0, num: 1, den: 2, bhvr: 6 },
    { val: BASE_PITCH + 7, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 5, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 3, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 5, num: 1, den: 2, bhvr: 4 },
    { val: BASE_PITCH + 3, num: 1, den: 4, bhvr: 4 },
    { val: BASE_PITCH + 5, num: 3, den: 4, bhvr: 4 },
    { val: BASE_PITCH + 3, num: 1, den: 2, bhvr: 5 },
];

/** Duration presets for the gesture rhythm editor */
const DURATION_PRESETS = [
    { label: '1/4', num: 1, den: 4 },
    { label: '1/2', num: 1, den: 2 },
    { label: '3/4', num: 3, den: 4 },
    { label: '1',   num: 1, den: 1 },
];

/** Behavior presets */
const BEHAVIOR_PRESETS = [
    { label: 'Step',   value: 0 },
    { label: 'Lin',    value: 1 },
    { label: 'Gl-T',   value: 2 },
    { label: 'Gl-S',   value: 3 },
    { label: 'Gl-M',   value: 4 },
    { label: 'Gl-L',   value: 5 },
    { label: 'Gl-H',   value: 6 },
];

class GestureWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'gesture', { processorOptions: options });
    }
    setTempo(bpm) {
        this.port.postMessage({ type: "tempo", data: +bpm });
    }
    setMelody(notes) {
        this.port.postMessage({ type: "set_melody", data: notes });
    }
}

export class GestureModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;
        this.melody = DEFAULT_MELODY.map(n => ({ ...n }));
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/gesture-processor.js');
        const wasmFile = await fetch('wasm/gesture.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new GestureWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
        this._buildUI();
    }

    /** Get the current melody as an array of vertices. */
    getMelody() {
        return this.melody.map(n => ({ ...n }));
    }

    /** Set a new melody and push it to the worklet. */
    setMelody(notes) {
        this.melody = notes.map(n => ({ ...n }));
        if (this.node) this.node.setMelody(this.melody);
    }

    /** Reset to the default Tom's Diner melody. */
    resetMelody() {
        this.melody = DEFAULT_MELODY.map(n => ({ ...n }));
        if (this.node) this.node.setMelody(this.melody);
    }

    _buildUI() {
        const slider = document.getElementById('gesture-tempo');
        const output = document.getElementById('gesture-tempo-val');
        slider.addEventListener('input', (e) => {
            output.textContent = `${e.target.value} BPM`;
            if (this.node) this.node.setTempo(e.target.value);
        });
    }
}

export { DEFAULT_MELODY, DURATION_PRESETS, BEHAVIOR_PRESETS, BASE_PITCH };
