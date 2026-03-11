/**
 * chords.js - 4-voice vocal choir ensemble.
 * Select from preset chord voicings. Each chord is a set of 4 semitone
 * offsets relative to a transposable base note. The WASM engine blends
 * 4 vocal synthesis voices to create a choir-like sound.
 */

const CHORDS = [
    { name: "I",     offsets: [0, 7, 0, 4] },
    { name: "ii",    offsets: [-2, 7, 0, 2] },
    { name: "I/3",   offsets: [0, 7, 4, 5] },
    { name: "IV",    offsets: [0, 4, 5, 7] },
    { name: "vi",    offsets: [-4, 3, 0, 8] },
    { name: "V",     offsets: [-5, 5, 2, 10] },
    { name: "Oct",   offsets: [-12, 0, 4, 12] },
    { name: "Oct+2", offsets: [-12, 14, 4, 12] },
    { name: "Oct0",  offsets: [-12, 12, 4, 12] },
    { name: "Oct+4", offsets: [-12, 16, 2, 12] },
    { name: "Oct+5", offsets: [-12, 16, 5, 12] },
    { name: "Oct+2b", offsets: [-12, 14, 5, 12] },
];

class VocalChordsWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'vocal-chords', { processorOptions: options });
        this.base = 63;
    }

    setChord(offsets) {
        const chord = offsets.map(o => (o + this.base) * (this.base >= 0 ? 1 : -1));
        // Transpose relative to base
        const transposed = [];
        for (let i = 0; i < 4; i++) {
            transposed[i] = offsets[i] + this.base;
        }
        this.port.postMessage({ type: "chord", data: transposed });
    }

    setBase(base) {
        this.base = +base;
    }
}

export class ChordsModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;
        this.selectedIdx = -1;
        this.buttons = [];
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/vocal-chords-processor.js');
        const wasmFile = await fetch('wasm/vocal_chords.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new VocalChordsWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
        this._buildUI();
        // Start with chord 0
        this._selectChord(0);
    }

    _buildUI() {
        const grid = document.getElementById('chord-grid');

        // Base note slider
        const baseSlider = document.getElementById('chords-base');
        const baseVal = document.getElementById('chords-base-val');
        baseSlider.addEventListener('input', (e) => {
            baseVal.textContent = e.target.value;
            if (this.node) {
                this.node.setBase(e.target.value);
                // Re-apply current chord with new base
                if (this.selectedIdx >= 0) {
                    this.node.setChord(CHORDS[this.selectedIdx].offsets);
                }
            }
        });

        // Chord buttons
        CHORDS.forEach((chord, i) => {
            const btn = document.createElement('button');
            btn.className = 'chord-btn';
            btn.textContent = chord.name;
            btn.addEventListener('click', () => this._selectChord(i));
            grid.appendChild(btn);
            this.buttons.push(btn);
        });
    }

    _selectChord(idx) {
        if (this.selectedIdx >= 0) {
            this.buttons[this.selectedIdx].classList.remove('selected');
        }
        this.selectedIdx = idx;
        this.buttons[idx].classList.add('selected');
        if (this.node) {
            this.node.setChord(CHORDS[idx].offsets);
        }
    }
}
