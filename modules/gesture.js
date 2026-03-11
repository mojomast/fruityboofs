/**
 * gesture.js - Gesture synthesis demo (Tom's Diner).
 * Plays a vocal synth performance of "Tom's Diner" by Suzanne Vega.
 * The tempo slider stretches/squashes gesture timing in real-time
 * using a phase-locked loop inside the WASM engine.
 */

class GestureWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'gesture', { processorOptions: options });
    }
    setTempo(bpm) {
        this.port.postMessage({ type: "tempo", data: +bpm });
    }
}

export class GestureModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/gesture-processor.js');
        const wasmFile = await fetch('wasm/gesture.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new GestureWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
        this._buildUI();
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
