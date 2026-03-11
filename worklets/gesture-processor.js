class GestureProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super(options);
        const wasmBytes = options.processorOptions.wasmBytes;
        const mod = new WebAssembly.Module(wasmBytes);
        this.wasm = new WebAssembly.Instance(mod, {});
        this.gpath = this.wasm.exports.genseq();
        this.dsp = this.wasm.exports.newdsp(sampleRate, this.gpath);
        this.outptr = this.wasm.exports.alloc(128);
        this.outbuf = new Float32Array(
            this.wasm.exports.memory.buffer,
            this.outptr,
            128
        );
        this.port.onmessage = (event) => this.onmessage(event.data);
    }

    process(inputs, outputs, parameters) {
        const output = outputs[0];
        this.wasm.exports.process(this.dsp, this.outptr, 128);
        // Re-bind outbuf in case memory grew
        if (this.outbuf.buffer !== this.wasm.exports.memory.buffer) {
            this.outbuf = new Float32Array(
                this.wasm.exports.memory.buffer,
                this.outptr,
                128
            );
        }
        for (let c = 0; c < output.length; ++c) {
            const outChan = output[c];
            for (let i = 0; i < outChan.length; ++i) {
                outChan[i] = this.outbuf[i];
            }
        }
        return true;
    }

    onmessage(event) {
        if (event.type === "tempo") {
            this.wasm.exports.set_tempo(this.dsp, event.data);
        } else if (event.type === "set_melody") {
            this._rebuildGesture(event.data);
        }
    }

    /**
     * Rebuild the gesture path from an array of note vertices.
     * Each vertex: { val: pitch, num: numerator, den: denominator, bhvr: behavior }
     * Behaviors: 0=Step, 1=Linear, 2=GlissTiny, 3=GlissSmall,
     *            4=GlissMedium, 5=GlissLarge, 6=GlissHuge
     */
    _rebuildGesture(notes) {
        if (!notes || !notes.length) return;
        const w = this.wasm.exports;
        const gst = w.gesture_new();
        for (const n of notes) {
            w.gesture_append(
                gst,
                n.val,
                n.num ?? 1,
                n.den ?? 2,
                n.bhvr ?? 4
            );
        }
        w.gesture_loop(gst);
        w.gesture_done(gst);
        w.set_gesture(this.dsp, gst);
    }
}

registerProcessor('gesture', GestureProcessor);
