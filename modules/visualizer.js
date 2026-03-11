/**
 * visualizer.js — Waveform / spectrum display for Fruity Boofs.
 *
 * Renders an AnalyserNode's data onto a canvas element using
 * requestAnimationFrame. Two modes:
 *   - 'waveform'  — time-domain oscilloscope line
 *   - 'spectrum'  — frequency bars with gradient fill
 *
 * Usage:
 *   const viz = new Visualizer({
 *       analyser: mixer.masterAnalyser,
 *       container: document.getElementById('viz-container'),
 *       mode: 'waveform'
 *   });
 *   viz.start();
 *   viz.setMode('spectrum');
 *   viz.stop();
 *   viz.destroy();
 */

// Theme colours (match style.css :root vars)
const BG_COLOR       = '#0c0c18';
const WAVE_COLOR     = '#00d4aa';
const SPEC_COLOR_LO  = '#00d4aa';   // --accent
const SPEC_COLOR_HI  = '#dd44ff';   // --gesture-color
const GRID_COLOR     = 'rgba(255, 255, 255, 0.04)';

const CANVAS_HEIGHT  = 80;          // fixed height in CSS px

export class Visualizer {
    /**
     * @param {Object} cfg
     * @param {AnalyserNode} cfg.analyser - Web Audio AnalyserNode to read from
     * @param {HTMLElement}  cfg.container - DOM element to append the canvas into
     * @param {'waveform'|'spectrum'} [cfg.mode='waveform'] - initial display mode
     */
    constructor({ analyser, container, mode = 'waveform' }) {
        this.analyser  = analyser;
        this.container = container;
        this.mode      = mode;
        this._rafId    = null;
        this._running  = false;

        // Pre-allocate typed arrays for efficient analyser reads.
        // frequencyBinCount = fftSize / 2 (128 for fftSize 256).
        this._timeBuf = new Uint8Array(this.analyser.frequencyBinCount);
        this._freqBuf = new Uint8Array(this.analyser.frequencyBinCount);

        // Build canvas
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'visualizer-canvas';
        this.canvas.style.width  = '100%';
        this.canvas.style.height = CANVAS_HEIGHT + 'px';
        this.canvas.style.display = 'block';
        this.canvas.style.borderRadius = '4px';
        this.ctx = this.canvas.getContext('2d');
        this.container.appendChild(this.canvas);

        // Match canvas pixel dimensions to its CSS layout size
        this._handleResize = () => this._syncSize();
        this._resizeObserver = new ResizeObserver(this._handleResize);
        this._resizeObserver.observe(this.canvas);
        this._syncSize();

        // Pre-build the spectrum gradient (recreated on resize)
        this._specGradient = null;
        this._buildGradient();
    }

    // ── public API ──────────────────────────────────

    /** Switch between 'waveform' and 'spectrum' mode. */
    setMode(mode) {
        if (mode !== 'waveform' && mode !== 'spectrum') return;
        this.mode = mode;
    }

    /** Start the animation loop. */
    start() {
        if (this._running) return;
        this._running = true;
        this._tick();
    }

    /** Stop the animation loop. Draws one final idle frame. */
    stop() {
        this._running = false;
        if (this._rafId != null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        // Draw a clean idle frame
        this._drawIdle();
    }

    /** Tear down completely — stop animation, remove canvas, disconnect observers. */
    destroy() {
        this.stop();
        this._resizeObserver.disconnect();
        if (this.canvas.parentNode) {
            this.canvas.parentNode.removeChild(this.canvas);
        }
        this.analyser  = null;
        this.container = null;
    }

    // ── internal: sizing ────────────────────────────

    /** Sync the canvas bitmap resolution to its CSS layout size (for crisp drawing). */
    _syncSize() {
        const dpr = window.devicePixelRatio || 1;
        const rect = this.canvas.getBoundingClientRect();
        const w = Math.round(rect.width  * dpr);
        const h = Math.round(rect.height * dpr);
        if (this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width  = w;
            this.canvas.height = h;
            this._buildGradient();
        }
    }

    /** Pre-build a vertical gradient for spectrum bars. */
    _buildGradient() {
        if (!this.ctx) return;
        const h = this.canvas.height;
        if (h === 0) return;
        this._specGradient = this.ctx.createLinearGradient(0, h, 0, 0);
        this._specGradient.addColorStop(0, SPEC_COLOR_LO);
        this._specGradient.addColorStop(1, SPEC_COLOR_HI);
    }

    // ── internal: animation ─────────────────────────

    /** rAF tick — read data and draw, then schedule next frame. */
    _tick() {
        if (!this._running) return;
        this._rafId = requestAnimationFrame(() => this._tick());

        if (this.mode === 'waveform') {
            this._drawWaveform();
        } else {
            this._drawSpectrum();
        }
    }

    // ── internal: drawing ───────────────────────────

    /** Draw the time-domain waveform as a continuous line. */
    _drawWaveform() {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;
        const buf = this._timeBuf;

        this.analyser.getByteTimeDomainData(buf);

        // Background
        ctx.fillStyle = BG_COLOR;
        ctx.fillRect(0, 0, W, H);

        // Subtle centre line
        ctx.strokeStyle = GRID_COLOR;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, H / 2);
        ctx.lineTo(W, H / 2);
        ctx.stroke();

        // Waveform path
        ctx.strokeStyle = WAVE_COLOR;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();

        const len = buf.length;
        const sliceW = W / len;

        for (let i = 0; i < len; i++) {
            // buf[i] is 0-255, 128 = silence centre
            const y = (buf[i] / 255) * H;
            if (i === 0) {
                ctx.moveTo(0, y);
            } else {
                ctx.lineTo(i * sliceW, y);
            }
        }

        ctx.stroke();
    }

    /** Draw the frequency spectrum as vertical bars with a gradient fill. */
    _drawSpectrum() {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;
        const buf = this._freqBuf;

        this.analyser.getByteFrequencyData(buf);

        // Background
        ctx.fillStyle = BG_COLOR;
        ctx.fillRect(0, 0, W, H);

        const len = buf.length;
        // Bar width: fill the canvas, with a 1px gap between bars
        const barW = Math.max(1, (W / len) - 1);
        const step = W / len;

        ctx.fillStyle = this._specGradient;

        for (let i = 0; i < len; i++) {
            // buf[i] is 0-255
            const barH = (buf[i] / 255) * H;
            const x = i * step;
            ctx.fillRect(x, H - barH, barW, barH);
        }
    }

    /** Draw a blank idle frame (used when stopped). */
    _drawIdle() {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;

        ctx.fillStyle = BG_COLOR;
        ctx.fillRect(0, 0, W, H);

        // Flat centre line to indicate idle state
        ctx.strokeStyle = WAVE_COLOR + '40'; // ~25% opacity
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, H / 2);
        ctx.lineTo(W, H / 2);
        ctx.stroke();
    }
}
