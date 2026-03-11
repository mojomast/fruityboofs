/**
 * piano-roll.js — Reusable canvas-based piano roll for Fruity Boofs.
 *
 * Draws a grid: columns = sequencer steps, rows = pitch values.
 * Click to place/remove notes, drag vertically to paint a run.
 * Right-click to erase.
 *
 * Config object:
 *   container   – parent DOM element to append the canvas into
 *   rows        – array of {value, label} from BOTTOM (low) to TOP (high)
 *   steps       – number of sequencer steps (16/32/64)
 *   color       – accent colour for filled cells
 *   onChange(step, value|null) – called when user edits a cell
 *
 * Public API:
 *   setSteps(n)           – resize to n columns
 *   setNote(step, value)  – fill a cell (value = row value or null to clear)
 *   getNote(step)         – returns current value at step (or null)
 *   highlightStep(step)   – draw a playhead column
 *   clearHighlight()      – remove playhead
 *   loadPattern(arr)      – bulk-load an array of values/null (length = steps)
 *   getPattern()           – returns array copy
 *   redraw()
 */

const CELL_W   = 36;   // match .seq-step width
const CELL_H   = 14;   // row height in px
const LABEL_W  = 38;   // width reserved for row labels
const HEADER_H = 18;   // height for column numbers

export class PianoRoll {
    constructor(cfg) {
        this.rows      = cfg.rows;          // [{value, label}, ...]  bottom-to-top
        this.steps     = cfg.steps ?? 16;
        this.color     = cfg.color ?? '#00d4aa';
        this.onChange   = cfg.onChange ?? (() => {});

        // Internal state: notes[step] = row value | null
        this.notes = new Array(this.steps).fill(null);
        this.playhead = -1;

        // Build canvas
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'piano-roll-canvas';
        this.ctx = this.canvas.getContext('2d');
        cfg.container.appendChild(this.canvas);

        this._resize();
        this._bindMouse();
        this.redraw();
    }

    /* ── sizing ─────────────────────────────────────── */

    _resize() {
        this.canvas.width  = LABEL_W + this.steps * CELL_W;
        this.canvas.height = HEADER_H + this.rows.length * CELL_H;
        // Set CSS size to match so it scrolls properly
        this.canvas.style.width  = this.canvas.width + 'px';
        this.canvas.style.height = this.canvas.height + 'px';
    }

    setSteps(n) {
        const old = this.notes;
        this.steps = n;
        this.notes = new Array(n).fill(null);
        for (let i = 0; i < Math.min(old.length, n); i++) this.notes[i] = old[i];
        this._resize();
        this.redraw();
    }

    /* ── public data API ────────────────────────────── */

    setNote(step, value) {
        if (step < 0 || step >= this.steps) return;
        this.notes[step] = value;
        this.redraw();
    }

    getNote(step) {
        return this.notes[step] ?? null;
    }

    loadPattern(arr) {
        for (let i = 0; i < this.steps; i++) {
            this.notes[i] = (arr && arr[i] != null) ? arr[i] : null;
        }
        this.redraw();
    }

    getPattern() {
        return this.notes.slice();
    }

    highlightStep(step) {
        this.playhead = step;
        this.redraw();
    }

    clearHighlight() {
        this.playhead = -1;
        this.redraw();
    }

    /* ── mouse interaction ──────────────────────────── */

    _bindMouse() {
        let painting = false;
        let erasing  = false;

        const cellFromEvent = (e) => {
            const r = this.canvas.getBoundingClientRect();
            const sx = (e.clientX - r.left) * (this.canvas.width / r.width);
            const sy = (e.clientY - r.top)  * (this.canvas.height / r.height);
            const col = Math.floor((sx - LABEL_W) / CELL_W);
            const rowIdx = Math.floor((sy - HEADER_H) / CELL_H);
            if (col < 0 || col >= this.steps) return null;
            if (rowIdx < 0 || rowIdx >= this.rows.length) return null;
            // rows array is bottom-to-top, canvas draws top-to-bottom
            const flipped = this.rows.length - 1 - rowIdx;
            return { step: col, rowIdx: flipped, value: this.rows[flipped].value };
        };

        const apply = (e) => {
            const c = cellFromEvent(e);
            if (!c) return;
            if (erasing) {
                this.notes[c.step] = null;
            } else {
                this.notes[c.step] = c.value;
            }
            this.onChange(c.step, this.notes[c.step]);
            this.redraw();
        };

        this.canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            this.canvas.setPointerCapture(e.pointerId);
            const c = cellFromEvent(e);
            if (!c) return;
            // Right-click or if cell already has this value => erase
            if (e.button === 2 || this.notes[c.step] === c.value) {
                erasing = true;
            } else {
                erasing = false;
            }
            painting = true;
            apply(e);
        });

        this.canvas.addEventListener('pointermove', (e) => {
            if (!painting) return;
            apply(e);
        });

        const up = () => { painting = false; erasing = false; };
        this.canvas.addEventListener('pointerup', up);
        this.canvas.addEventListener('pointercancel', up);

        // Prevent context menu on right-click
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    /* ── drawing ────────────────────────────────────── */

    redraw() {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;
        const nRows = this.rows.length;

        // background
        ctx.fillStyle = '#0c0c18';
        ctx.fillRect(0, 0, W, H);

        // --- column header numbers ---
        ctx.fillStyle = '#666680';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let s = 0; s < this.steps; s++) {
            const x = LABEL_W + s * CELL_W + CELL_W / 2;
            ctx.fillText(s + 1, x, HEADER_H / 2);
        }

        // --- row labels (drawn bottom-to-top in data, top-to-bottom visually) ---
        ctx.textAlign = 'right';
        ctx.font = '10px monospace';
        for (let r = 0; r < nRows; r++) {
            const flipped = nRows - 1 - r; // visual row index
            const y = HEADER_H + flipped * CELL_H + CELL_H / 2;
            // Alternate shade for black/white keys feel
            const isAccidental = this._isAccidental(r);
            ctx.fillStyle = isAccidental ? '#0e0e1c' : '#111124';
            ctx.fillRect(0, HEADER_H + flipped * CELL_H, LABEL_W, CELL_H);
            ctx.fillStyle = isAccidental ? '#555570' : '#888899';
            ctx.fillText(this.rows[r].label, LABEL_W - 4, y);
        }

        // --- grid cells ---
        for (let s = 0; s < this.steps; s++) {
            for (let r = 0; r < nRows; r++) {
                const flipped = nRows - 1 - r;
                const x = LABEL_W + s * CELL_W;
                const y = HEADER_H + flipped * CELL_H;
                const isAccidental = this._isAccidental(r);

                // cell bg
                ctx.fillStyle = isAccidental ? '#0e0e1c' : '#111124';
                ctx.fillRect(x, y, CELL_W, CELL_H);

                // beat lines
                if (s % 4 === 0) {
                    ctx.fillStyle = 'rgba(255,255,255,0.06)';
                    ctx.fillRect(x, y, 1, CELL_H);
                }

                // grid border
                ctx.strokeStyle = '#1a1a30';
                ctx.strokeRect(x + 0.5, y + 0.5, CELL_W - 1, CELL_H - 1);
            }
        }

        // --- filled notes ---
        for (let s = 0; s < this.steps; s++) {
            if (this.notes[s] == null) continue;
            const rowIdx = this.rows.findIndex(r => r.value === this.notes[s]);
            if (rowIdx < 0) continue;
            const flipped = nRows - 1 - rowIdx;
            const x = LABEL_W + s * CELL_W;
            const y = HEADER_H + flipped * CELL_H;
            ctx.fillStyle = this.color;
            ctx.fillRect(x + 1, y + 1, CELL_W - 2, CELL_H - 2);
            // small inner bevel
            ctx.fillStyle = 'rgba(255,255,255,0.15)';
            ctx.fillRect(x + 1, y + 1, CELL_W - 2, 2);
        }

        // --- playhead ---
        if (this.playhead >= 0 && this.playhead < this.steps) {
            const x = LABEL_W + this.playhead * CELL_W;
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(x, HEADER_H, CELL_W, nRows * CELL_H);
            ctx.strokeStyle = 'rgba(0,212,170,0.6)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, HEADER_H, CELL_W, nRows * CELL_H);
            ctx.lineWidth = 1;
        }
    }

    /** Determine if a row value corresponds to a "black key" for visual styling. */
    _isAccidental(rowIdx) {
        const row = this.rows[rowIdx];
        if (row == null) return false;
        // If the value looks like a MIDI note number, use standard piano mapping
        if (typeof row.value === 'number' && row.value >= 0 && row.value <= 127) {
            const pc = row.value % 12;
            return [1,3,6,8,10].includes(pc); // C#, D#, F#, G#, A#
        }
        return rowIdx % 2 === 1; // fallback: alternate rows
    }
}

/* ── Helper: build standard rows arrays ──────────────── */

const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

/**
 * Build rows for a MIDI note range (low..high inclusive).
 * Returns [{value: midiNote, label: 'C4'}, ...] bottom-to-top.
 */
export function midiRows(low, high) {
    const rows = [];
    for (let n = low; n <= high; n++) {
        const name = NOTE_NAMES[n % 12];
        const oct  = Math.floor(n / 12) - 1;
        rows.push({ value: n, label: `${name}${oct}` });
    }
    return rows;
}

/**
 * Build rows for Trio's 0-1 normalised pitch (13 steps).
 * Value stored as 0..12 integer, mapped to 0-1 on dispatch.
 */
export function trioRows() {
    const rows = [];
    for (let i = 0; i <= 12; i++) {
        rows.push({ value: i, label: `${i}` });
    }
    return rows;
}

/**
 * Build rows for chord index selection.
 */
export function chordRows(chordList) {
    return chordList.map((c, i) => ({ value: i, label: c.name }));
}
