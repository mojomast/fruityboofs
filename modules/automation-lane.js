/**
 * automation-lane.js — Breakpoint envelope editor for Fruity Boofs.
 *
 * Canvas-based lane: columns = sequencer steps, Y = parameter value.
 * Click to add breakpoints, drag to move, right-click to delete.
 * Linearly interpolates between breakpoints for per-step values.
 */

const CELL_W   = 36;   // match sequencer step width
const LANE_H   = 80;   // lane height in px
const LABEL_W  = 60;   // left label area
const HIT_R    = 8;    // click radius for grabbing a breakpoint

export class AutomationLane {
    constructor(cfg) {
        this.label    = cfg.label ?? 'Param';
        this.steps    = cfg.steps ?? 16;
        this.color    = cfg.color ?? '#00d4aa';
        this.min      = cfg.min ?? 0;
        this.max      = cfg.max ?? 1;
        this.default  = cfg.defaultValue ?? (cfg.min + cfg.max) / 2;
        this.onChange  = cfg.onChange ?? (() => {});

        // Breakpoints: [{step, value}] sorted by step
        // value is normalized 0-1 internally
        this.breakpoints = [];
        this.playhead = -1;

        // Build canvas
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'automation-lane-canvas';
        this.ctx = this.canvas.getContext('2d');
        cfg.container.appendChild(this.canvas);

        this._resize();
        this._bindMouse();
        this.redraw();
    }

    // ── sizing ──────────────────────────────────────

    _resize() {
        this.canvas.width  = LABEL_W + this.steps * CELL_W;
        this.canvas.height = LANE_H;
        this.canvas.style.width  = this.canvas.width + 'px';
        this.canvas.style.height = this.canvas.height + 'px';
    }

    setSteps(n) {
        this.steps = n;
        // Remove breakpoints beyond new length
        this.breakpoints = this.breakpoints.filter(bp => bp.step < n);
        this._resize();
        this.redraw();
    }

    // ── public data API ─────────────────────────────

    loadBreakpoints(arr) {
        this.breakpoints = (arr || [])
            .map(bp => ({ step: bp.step, value: bp.value }))
            .filter(bp => bp.step >= 0 && bp.step < this.steps)
            .sort((a, b) => a.step - b.step);
        this.redraw();
    }

    getBreakpoints() {
        return this.breakpoints.map(bp => ({ ...bp }));
    }

    /** Return array[steps] of interpolated values mapped to min..max. */
    getStepValues() {
        const out = new Array(this.steps);
        if (this.breakpoints.length === 0) {
            out.fill(this.default);
            return out;
        }
        for (let s = 0; s < this.steps; s++) {
            out[s] = this._interpolate(s);
        }
        return out;
    }

    clear() {
        this.breakpoints = [];
        this.redraw();
        this.onChange(this.getStepValues());
    }

    highlightStep(step) {
        this.playhead = step;
        this.redraw();
    }

    clearHighlight() {
        this.playhead = -1;
        this.redraw();
    }

    // ── interpolation ───────────────────────────────

    /** Get value at a step, interpolated & mapped to min..max. */
    _interpolate(step) {
        const bps = this.breakpoints;
        if (bps.length === 0) return this.default;

        // Before first breakpoint: hold first value
        if (step <= bps[0].step) return this._toReal(bps[0].value);
        // After last breakpoint: hold last value
        if (step >= bps[bps.length - 1].step) return this._toReal(bps[bps.length - 1].value);

        // Find surrounding breakpoints
        for (let i = 0; i < bps.length - 1; i++) {
            if (step >= bps[i].step && step <= bps[i + 1].step) {
                const span = bps[i + 1].step - bps[i].step;
                if (span === 0) return this._toReal(bps[i].value);
                const t = (step - bps[i].step) / span;
                const norm = bps[i].value + t * (bps[i + 1].value - bps[i].value);
                return this._toReal(norm);
            }
        }
        return this.default;
    }

    /** Normalized 0-1 -> real min..max */
    _toReal(norm) {
        return this.min + norm * (this.max - this.min);
    }

    /** Real min..max -> normalized 0-1 */
    _toNorm(real) {
        if (this.max === this.min) return 0;
        return (real - this.min) / (this.max - this.min);
    }

    // continued in _bindMouse and redraw below...

    // ── mouse interaction ───────────────────────────

    _bindMouse() {
        let dragging = null;   // index into breakpoints, or null
        let painting = false;  // freehand draw mode

        const posFromEvent = (e) => {
            const r = this.canvas.getBoundingClientRect();
            const sx = (e.clientX - r.left) * (this.canvas.width / r.width);
            const sy = (e.clientY - r.top)  * (this.canvas.height / r.height);
            const step = Math.round((sx - LABEL_W) / CELL_W - 0.5);
            // Y: top = 1.0, bottom = 0.0
            const norm = 1 - Math.max(0, Math.min(1, sy / LANE_H));
            return {
                step: Math.max(0, Math.min(this.steps - 1, step)),
                value: norm,
                px: sx, py: sy
            };
        };

        const findNearest = (px, py) => {
            let best = -1, bestDist = HIT_R + 1;
            for (let i = 0; i < this.breakpoints.length; i++) {
                const bp = this.breakpoints[i];
                const bx = LABEL_W + bp.step * CELL_W + CELL_W / 2;
                const by = (1 - bp.value) * LANE_H;
                const d = Math.hypot(px - bx, py - by);
                if (d < bestDist) { bestDist = d; best = i; }
            }
            return best;
        };

        const addOrUpdate = (step, value) => {
            const idx = this.breakpoints.findIndex(bp => bp.step === step);
            if (idx >= 0) {
                this.breakpoints[idx].value = value;
            } else {
                this.breakpoints.push({ step, value });
                this.breakpoints.sort((a, b) => a.step - b.step);
            }
        };

        this.canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            this.canvas.setPointerCapture(e.pointerId);
            const pos = posFromEvent(e);

            // Right-click: delete nearest breakpoint
            if (e.button === 2) {
                const idx = findNearest(pos.px, pos.py);
                if (idx >= 0) {
                    this.breakpoints.splice(idx, 1);
                    this.redraw();
                    this.onChange(this.getStepValues());
                }
                return;
            }

            // Left click: try to grab existing breakpoint
            const idx = findNearest(pos.px, pos.py);
            if (idx >= 0) {
                dragging = idx;
            } else {
                // Add new breakpoint and start freehand painting
                addOrUpdate(pos.step, pos.value);
                painting = true;
                this.redraw();
                this.onChange(this.getStepValues());
            }
        });

        this.canvas.addEventListener('pointermove', (e) => {
            if (dragging != null) {
                const pos = posFromEvent(e);
                this.breakpoints[dragging].step = pos.step;
                this.breakpoints[dragging].value = pos.value;
                this.breakpoints.sort((a, b) => a.step - b.step);
                // Re-find our dragged bp after sort
                dragging = this.breakpoints.findIndex(
                    bp => bp.step === pos.step && bp.value === pos.value
                );
                this.redraw();
                this.onChange(this.getStepValues());
            } else if (painting) {
                const pos = posFromEvent(e);
                addOrUpdate(pos.step, pos.value);
                this.redraw();
                this.onChange(this.getStepValues());
            }
        });

        const up = () => {
            dragging = null;
            painting = false;
        };
        this.canvas.addEventListener('pointerup', up);
        this.canvas.addEventListener('pointercancel', up);
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // ── drawing ─────────────────────────────────────

    redraw() {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = LANE_H;

        // Background
        ctx.fillStyle = '#0c0c18';
        ctx.fillRect(0, 0, W, H);

        // Label area background
        ctx.fillStyle = '#111124';
        ctx.fillRect(0, 0, LABEL_W, H);

        // Label text
        ctx.fillStyle = '#888899';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.label, LABEL_W / 2, H / 2);

        // Min/max labels
        ctx.fillStyle = '#555570';
        ctx.font = '9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(this._fmtVal(this.max), LABEL_W / 2, 8);
        ctx.fillText(this._fmtVal(this.min), LABEL_W / 2, H - 6);

        // Reference lines at 25%, 50%, 75%
        ctx.strokeStyle = 'rgba(255,255,255,0.04)';
        ctx.lineWidth = 1;
        for (const frac of [0.25, 0.5, 0.75]) {
            const y = frac * H;
            ctx.beginPath();
            ctx.moveTo(LABEL_W, y);
            ctx.lineTo(W, y);
            ctx.stroke();
        }

        // Beat lines every 4 steps
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        for (let s = 0; s < this.steps; s += 4) {
            const x = LABEL_W + s * CELL_W;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, H);
            ctx.stroke();
        }

        // Envelope fill + line
        if (this.breakpoints.length > 0) {
            this._drawEnvelope(ctx, W, H);
        }

        // Playhead
        if (this.playhead >= 0 && this.playhead < this.steps) {
            const x = LABEL_W + this.playhead * CELL_W;
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.fillRect(x, 0, CELL_W, H);
            ctx.strokeStyle = 'rgba(0,212,170,0.5)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, 0, CELL_W, H);
            ctx.lineWidth = 1;
        }
    }

    _drawEnvelope(ctx, W, H) {
        const bps = this.breakpoints;
        const toX = (step) => LABEL_W + step * CELL_W + CELL_W / 2;
        const toY = (val) => (1 - val) * H;

        // Build path points (extend to edges)
        const pts = [];
        // Start: hold first value to step 0
        pts.push({ x: LABEL_W, y: toY(bps[0].value) });
        for (const bp of bps) {
            pts.push({ x: toX(bp.step), y: toY(bp.value) });
        }
        // End: hold last value to last step
        pts.push({ x: LABEL_W + this.steps * CELL_W, y: toY(bps[bps.length - 1].value) });

        // Filled area under curve
        ctx.beginPath();
        ctx.moveTo(pts[0].x, H);
        for (const p of pts) ctx.lineTo(p.x, p.y);
        ctx.lineTo(pts[pts.length - 1].x, H);
        ctx.closePath();
        ctx.fillStyle = this.color + '18'; // ~10% opacity
        ctx.fill();

        // Line
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = this.color;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 1;

        // Breakpoint dots
        for (const bp of bps) {
            const cx = toX(bp.step);
            const cy = toY(bp.value);
            ctx.beginPath();
            ctx.arc(cx, cy, 4, 0, Math.PI * 2);
            ctx.fillStyle = this.color;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(cx, cy, 4, 0, Math.PI * 2);
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 1;
            ctx.stroke();
        }
    }

    _fmtVal(v) {
        return Number.isInteger(v) ? v.toString() : v.toFixed(1);
    }
}
