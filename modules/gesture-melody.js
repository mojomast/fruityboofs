/**
 * gesture-melody.js — Canvas-based melody editor for the Gesture engine.
 *
 * Unlike the sequencer piano roll (which has fixed steps matching the sequencer),
 * this editor shows the gesture's own note sequence — a variable-length list of
 * pitch vertices, each with its own duration and gliss behavior.
 *
 * Columns = note index in the gesture sequence
 * Rows    = MIDI-ish pitch values (56–80, covers the gesture's useful range)
 *
 * Click a cell to set that note's pitch. The note's duration and behavior
 * come from the toolbar selects. Right-click to restore default pitch.
 */

const CELL_W   = 42;
const CELL_H   = 14;
const LABEL_W  = 38;
const HEADER_H = 22;
const PITCH_LOW  = 56;
const PITCH_HIGH = 80;

const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

function noteName(midi) {
    const name = NOTE_NAMES[midi % 12];
    const oct  = Math.floor(midi / 12) - 1;
    return `${name}${oct}`;
}

function isAccidental(midi) {
    return [1,3,6,8,10].includes(midi % 12);
}

export class GestureMelodyEditor {
    /**
     * @param {Object} cfg
     * @param {HTMLElement} cfg.container
     * @param {Array}       cfg.melody  - initial melody array of {val, num, den, bhvr}
     * @param {string}      cfg.color
     * @param {Function}    cfg.onChange(melody) - called when user edits
     */
    constructor(cfg) {
        this.melody   = (cfg.melody || []).map(n => ({ ...n }));
        this.color    = cfg.color ?? '#dd44ff';
        this.onChange  = cfg.onChange ?? (() => {});
        this.selected = -1;  // selected note index
        this.nRows    = PITCH_HIGH - PITCH_LOW + 1;

        this.canvas = document.createElement('canvas');
        this.canvas.className = 'piano-roll-canvas';
        this.ctx = this.canvas.getContext('2d');
        cfg.container.appendChild(this.canvas);

        this._resize();
        this._bindMouse();
        this.redraw();
    }

    // ── sizing ──────────────────────────────────────

    _resize() {
        const cols = Math.max(this.melody.length, 1);
        this.canvas.width  = LABEL_W + cols * CELL_W;
        this.canvas.height = HEADER_H + this.nRows * CELL_H;
        this.canvas.style.width  = this.canvas.width + 'px';
        this.canvas.style.height = this.canvas.height + 'px';
    }

    // ── public API ──────────────────────────────────

    /** Load a melody array and redraw. */
    loadMelody(melody) {
        this.melody = (melody || []).map(n => ({ ...n }));
        this.selected = -1;
        this._resize();
        this.redraw();
    }

    /** Get current melody as array of {val, num, den, bhvr}. */
    getMelody() {
        return this.melody.map(n => ({ ...n }));
    }

    /** Add a note at the end with given properties. */
    addNote(val, num, den, bhvr) {
        this.melody.push({ val, num: num ?? 1, den: den ?? 2, bhvr: bhvr ?? 4 });
        this._resize();
        this.redraw();
        this.onChange(this.getMelody());
    }

    /** Remove the last note. */
    removeLastNote() {
        if (this.melody.length <= 1) return;
        this.melody.pop();
        if (this.selected >= this.melody.length) this.selected = -1;
        this._resize();
        this.redraw();
        this.onChange(this.getMelody());
    }

    /** Set selected note index. */
    selectNote(idx) {
        this.selected = idx;
        this.redraw();
    }

    /** Update duration of selected note. */
    setSelectedDuration(num, den) {
        if (this.selected < 0 || this.selected >= this.melody.length) return;
        this.melody[this.selected].num = num;
        this.melody[this.selected].den = den;
        this.redraw();
        this.onChange(this.getMelody());
    }

    /** Update behavior of selected note. */
    setSelectedBehavior(bhvr) {
        if (this.selected < 0 || this.selected >= this.melody.length) return;
        this.melody[this.selected].bhvr = bhvr;
        this.redraw();
        this.onChange(this.getMelody());
    }

    // ── mouse interaction ───────────────────────────

    _bindMouse() {
        const cellFromEvent = (e) => {
            const r = this.canvas.getBoundingClientRect();
            const sx = (e.clientX - r.left) * (this.canvas.width / r.width);
            const sy = (e.clientY - r.top)  * (this.canvas.height / r.height);
            const col = Math.floor((sx - LABEL_W) / CELL_W);
            const rowIdx = Math.floor((sy - HEADER_H) / CELL_H);
            if (col < 0 || col >= this.melody.length) return null;
            if (rowIdx < 0 || rowIdx >= this.nRows) return null;
            // Rows: top = high pitch, bottom = low pitch
            const pitch = PITCH_HIGH - rowIdx;
            return { col, pitch };
        };

        this.canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            this.canvas.setPointerCapture(e.pointerId);
            const c = cellFromEvent(e);
            if (!c) return;

            if (e.button === 2) {
                // Right-click: reset note to default (base + 0)
                this.melody[c.col].val = 66;
                this.selected = c.col;
            } else {
                // Left click: set pitch
                this.melody[c.col].val = c.pitch;
                this.selected = c.col;
            }
            this.redraw();
            this.onChange(this.getMelody());
        });

        this.canvas.addEventListener('pointermove', (e) => {
            if (!(e.buttons & 1)) return;
            const c = cellFromEvent(e);
            if (!c) return;
            this.melody[c.col].val = c.pitch;
            this.selected = c.col;
            this.redraw();
            this.onChange(this.getMelody());
        });

        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // ── drawing ─────────────────────────────────────

    redraw() {
        const ctx = this.ctx;
        const cols = this.melody.length;
        const W = this.canvas.width;
        const H = this.canvas.height;

        // Background
        ctx.fillStyle = '#0c0c18';
        ctx.fillRect(0, 0, W, H);

        // Column headers (note index)
        ctx.fillStyle = '#666680';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let c = 0; c < cols; c++) {
            const x = LABEL_W + c * CELL_W + CELL_W / 2;
            ctx.fillText(c + 1, x, HEADER_H / 2);
        }

        // Row labels (pitch names)
        ctx.textAlign = 'right';
        for (let r = 0; r < this.nRows; r++) {
            const pitch = PITCH_HIGH - r;
            const y = HEADER_H + r * CELL_H + CELL_H / 2;
            const acc = isAccidental(pitch);
            ctx.fillStyle = acc ? '#0e0e1c' : '#111124';
            ctx.fillRect(0, HEADER_H + r * CELL_H, LABEL_W, CELL_H);
            ctx.fillStyle = acc ? '#555570' : '#888899';
            ctx.fillText(noteName(pitch), LABEL_W - 4, y);
        }

        // Grid cells
        for (let c = 0; c < cols; c++) {
            for (let r = 0; r < this.nRows; r++) {
                const pitch = PITCH_HIGH - r;
                const x = LABEL_W + c * CELL_W;
                const y = HEADER_H + r * CELL_H;
                const acc = isAccidental(pitch);

                ctx.fillStyle = acc ? '#0e0e1c' : '#111124';
                ctx.fillRect(x, y, CELL_W, CELL_H);

                ctx.strokeStyle = '#1a1a30';
                ctx.strokeRect(x + 0.5, y + 0.5, CELL_W - 1, CELL_H - 1);
            }
        }

        // Filled notes
        for (let c = 0; c < cols; c++) {
            const note = this.melody[c];
            if (!note) continue;
            const rowIdx = PITCH_HIGH - Math.round(note.val);
            if (rowIdx < 0 || rowIdx >= this.nRows) continue;
            const x = LABEL_W + c * CELL_W;
            const y = HEADER_H + rowIdx * CELL_H;
            ctx.fillStyle = this.color;
            ctx.fillRect(x + 1, y + 1, CELL_W - 2, CELL_H - 2);
            // Inner bevel
            ctx.fillStyle = 'rgba(255,255,255,0.15)';
            ctx.fillRect(x + 1, y + 1, CELL_W - 2, 2);
        }

        // Selected column highlight
        if (this.selected >= 0 && this.selected < cols) {
            const x = LABEL_W + this.selected * CELL_W;
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.fillRect(x, HEADER_H, CELL_W, this.nRows * CELL_H);
            ctx.strokeStyle = 'rgba(221,68,255,0.6)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, HEADER_H, CELL_W, this.nRows * CELL_H);
            ctx.lineWidth = 1;
        }

        // Duration/behavior labels under each column header
        ctx.font = '8px monospace';
        ctx.textAlign = 'center';
        for (let c = 0; c < cols; c++) {
            const note = this.melody[c];
            if (!note) continue;
            const x = LABEL_W + c * CELL_W + CELL_W / 2;
            // Show duration as fraction
            ctx.fillStyle = '#555570';
            const durStr = `${note.num}/${note.den}`;
            ctx.fillText(durStr, x, HEADER_H - 2);
        }
    }
}
