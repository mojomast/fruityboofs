/**
 * trio.js - Interactive 3-part harmony singing synthesizer.
 * Touch/drag on an XY pad. X axis selects pitch steps, Y axis shapes the vocal.
 * Uses a WASM-backed AudioWorklet for real-time vocal synthesis.
 */

class TrioWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'trio', { processorOptions: options });
    }
    move(x, y) { this.port.postMessage({ type: "move", x, y }); }
    on()       { this.port.postMessage({ type: "on" }); }
    off()      { this.port.postMessage({ type: "off" }); }
}

export class TrioModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;
        this.gate = false;
        this.totalSteps = 13;
        this.canvas = document.getElementById('trio-canvas');
        this.drawCtx = this.canvas.getContext('2d');
        this.circX = -1;
        this.circY = -1;
        this._bindEvents();
        this._draw();
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/trio-processor.js');
        const wasmFile = await fetch('wasm/trio.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new TrioWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
    }

    _clamp(x, mn, mx) {
        return Math.min(Math.max(x, mn), mx);
    }

    _sendMove(x, y) {
        if (!this.node || !this.gate) return;
        if (this.canvas.width === 0 || this.canvas.height === 0) return;
        const xn = this._clamp(x / this.canvas.width, 0, 1);
        const yn = this._clamp(y / this.canvas.height, 0, 1);
        this.node.move(xn, yn);
    }

    _bindEvents() {
        const c = this.canvas;
        c.addEventListener('pointerdown', (e) => {
            this.circX = e.offsetX;
            this.circY = e.offsetY;
            this.gate = true;
            if (this.node) { this.node.on(); }
            this._sendMove(this.circX, this.circY);
        }, false);

        c.addEventListener('pointermove', (e) => {
            this.circX = e.offsetX;
            this.circY = e.offsetY;
            this._sendMove(this.circX, this.circY);
        }, false);

        const upHandler = () => {
            this.gate = false;
            if (this.node) { this.node.off(); }
        };
        c.addEventListener('pointerup', upHandler, false);
        c.addEventListener('pointerleave', upHandler, false);
    }

    _draw() {
        const c = this.canvas;
        const ctx = this.drawCtx;
        const rect = c.parentElement.getBoundingClientRect();
        c.width = rect.width - 32; // account for padding
        c.height = 280;

        ctx.fillStyle = '#0d2626';
        ctx.fillRect(0, 0, c.width, c.height);

        // Grid lines
        const stepW = c.width / this.totalSteps;
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0, 212, 170, 0.2)';
        for (let i = 1; i < this.totalSteps; i++) {
            ctx.beginPath();
            ctx.moveTo(i * stepW, 0);
            ctx.lineTo(i * stepW, c.height);
            ctx.stroke();
        }

        // Touch indicator
        if (this.gate && this.circX >= 0 && this.circY >= 0) {
            ctx.fillStyle = 'rgba(0, 212, 170, 0.6)';
            ctx.beginPath();
            ctx.arc(this.circX, this.circY, 30, 0, Math.PI * 2);
            ctx.fill();

            // Crosshair
            ctx.strokeStyle = 'rgba(0, 212, 170, 0.4)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(this.circX, 0);
            ctx.lineTo(this.circX, c.height);
            ctx.moveTo(0, this.circY);
            ctx.lineTo(c.width, this.circY);
            ctx.stroke();
        }

        requestAnimationFrame(() => this._draw());
    }
}
