/**
 * poke.js - Pokeable character with vocal chatter synthesis.
 * A bouncy face that laughs when you poke it. Uses WASM-based
 * vocal chatter synthesis with mouth shape interpolation.
 * Renders with Canvas 2D (no p5.js dependency).
 */

class ChatterWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'chatter', { processorOptions: options });
        this.mouthopen = 0;
        this.mouthState = [0, 0, 0.0];
        this.port.onmessage = (event) => this._onmessage(event.data);
    }

    poll() {
        this.port.postMessage({ type: "mouthopen-get" });
        this.port.postMessage({ type: "mouthstate-get" });
    }

    poke() {
        this.port.postMessage({ type: "poke" });
    }

    _onmessage(event) {
        if (event.type === "mouthstate-rsp") {
            this.mouthState = event.data.slice();
        } else if (event.type === "mouthopen-rsp") {
            this.mouthopen = event.data;
        }
    }
}

export class PokeModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;

        this.canvas = document.getElementById('poke-canvas');
        this.drawCtx = this.canvas.getContext('2d');
        this.width = 350;
        this.height = 350;
        this.canvas.width = this.width;
        this.canvas.height = this.height;

        this.circRad = 50;
        this.circ = [this.width * 0.5, this.height * 0.5];
        this.circVelocity = [0, 0];
        this.pokeForce = 200;
        this.laughTimer = 0;
        this.lastTime = performance.now();

        this.mouthShapes = [
            [1.0, 0.5], [0.5, 1.0], [0.5, 0.5], [1.8, 0.2]
        ];
        this.closedMouth = [1.0, 0.04];

        this._bindEvents();
        this._draw();
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/chatter-processor.js');
        const wasmFile = await fetch('wasm/chatter.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new ChatterWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
    }

    _bindEvents() {
        this.canvas.addEventListener('click', (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const x = (e.clientX - rect.left) * (this.width / rect.width);
            const y = (e.clientY - rect.top) * (this.height / rect.height);
            this._checkIntersection(x, y);
        });
    }

    _checkIntersection(x, y) {
        const dx = this.circ[0] - x;
        const dy = this.circ[1] - y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > this.circRad * 2.0) return;

        if (this.node) this.node.poke();

        const nx = dx / dist;
        const ny = dy / dist;
        this.circVelocity[0] += nx * this.pokeForce;
        this.circVelocity[1] += ny * this.pokeForce;
        this.laughTimer = 0.5;
    }

    _checkWalls() {
        const r = this.circRad;
        if (this.circ[1] - r < 0) {
            this.circ[1] = r;
            this.circVelocity[1] *= -1;
        }
        if (this.circ[0] + r > this.width) {
            this.circ[0] = this.width - r;
            this.circVelocity[0] *= -1;
        }
        if (this.circ[1] + r > this.height) {
            this.circ[1] = this.height - r;
            this.circVelocity[1] *= -1;
        }
        if (this.circ[0] - r < 0) {
            this.circ[0] = r;
            this.circVelocity[0] *= -1;
        }
    }

    _computeMouthShape() {
        let ms = this.mouthShapes[0];
        let open = 1.0;
        if (this.node) {
            open = this.node.mouthopen;
            const state = this.node.mouthState;
            const s1 = this.mouthShapes[state[0]] || this.mouthShapes[0];
            const s2 = this.mouthShapes[state[1]] || this.mouthShapes[0];
            const pos = state[2];
            ms = [
                (1.0 - pos) * s1[0] + pos * s2[0],
                (1.0 - pos) * s1[1] + pos * s2[1]
            ];
        }
        return [
            open * ms[0] + (1.0 - open) * this.closedMouth[0],
            open * ms[1] + (1.0 - open) * this.closedMouth[1]
        ];
    }

    _draw() {
        const now = performance.now();
        const ds = (now - this.lastTime) * 0.001;
        this.lastTime = now;

        if (this.node) this.node.poll();
        if (this.laughTimer > 0) this.laughTimer -= ds;

        // Physics
        this.circ[0] += this.circVelocity[0] * ds;
        this.circ[1] += this.circVelocity[1] * ds;
        this.circVelocity[0] *= 0.99;
        this.circVelocity[1] *= 0.99;
        this._checkWalls();

        const ctx = this.drawCtx;
        const r = this.circRad;
        const cx = this.circ[0];
        const cy = this.circ[1];

        // Background
        ctx.fillStyle = '#1a1a2e';
        ctx.fillRect(0, 0, this.width, this.height);

        // Border
        ctx.strokeStyle = '#2a2a40';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, this.width - 2, this.height - 2);

        // Face circle
        ctx.fillStyle = '#ffdd44';
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const isLaughing = this.laughTimer > 0;

        // Eyes
        const leftEye = [cx - r * 0.45, cy - r * 0.3];
        const rightEye = [cx + r * 0.45, cy - r * 0.3];

        if (isLaughing) {
            // Closed happy eyes (arcs)
            ctx.strokeStyle = '#333';
            ctx.lineWidth = 2.5;
            for (const eye of [leftEye, rightEye]) {
                ctx.beginPath();
                ctx.arc(eye[0], eye[1], r * 0.18, Math.PI, 0);
                ctx.stroke();
            }
        } else {
            // Open eyes
            ctx.fillStyle = '#fff';
            for (const eye of [leftEye, rightEye]) {
                ctx.beginPath();
                ctx.arc(eye[0], eye[1], r * 0.22, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
            }
            // Pupils
            ctx.fillStyle = '#222';
            for (const eye of [leftEye, rightEye]) {
                ctx.beginPath();
                ctx.arc(eye[0], eye[1], r * 0.08, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Mouth
        const ms = this._computeMouthShape();
        ctx.fillStyle = '#333';
        ctx.beginPath();
        ctx.ellipse(cx, cy + r * 0.45, r * ms[0] * 0.4, r * ms[1] * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();

        requestAnimationFrame(() => this._draw());
    }
}
