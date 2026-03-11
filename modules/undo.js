/**
 * undo.js — Undo/Redo history manager for Fruity Boofs DAW.
 * Purely a data structure — no DOM, no audio, no side effects.
 *
 * Each entry is a deep-cloned snapshot of { tracks, automation }
 * representing the sequencer state at a point in time.
 *
 * Usage:
 *   const um = new UndoManager(50);
 *   um.push({ tracks: deepClone(pattern.tracks), automation: deepClone(pattern.automation) });
 *   const prev = um.undo();   // returns previous state or null
 *   const next = um.redo();   // returns next state or null
 */

export class UndoManager {
    /**
     * @param {number} maxHistory — maximum number of undo entries to keep.
     *        Oldest entries are discarded when the limit is exceeded.
     */
    constructor(maxHistory = 50) {
        this._maxHistory = maxHistory;
        this._history = [];   // stack of past states (oldest first)
        this._redo = [];      // stack of undone states (most recent undo first)
        this._current = null; // the "present" state snapshot
    }

    // ── Public API ─────────────────────────────────────────────

    /**
     * Record a new state snapshot. Clears the redo stack (any
     * "future" states are discarded when a new action occurs).
     *
     * The state is deep-cloned on push so the caller can freely
     * mutate their copy afterward.
     *
     * @param {{ tracks: object, automation: object }} state
     */
    push(state) {
        const cloned = _deepClone(state);

        // If we already have a "current" state, push it onto history
        if (this._current !== null) {
            this._history.push(this._current);

            // Enforce max history limit — drop oldest entries
            while (this._history.length > this._maxHistory) {
                this._history.shift();
            }
        }

        this._current = cloned;

        // New action invalidates the redo branch
        this._redo.length = 0;
    }

    /**
     * Step backward in history.
     * Returns the previous state snapshot, or null if nothing to undo.
     * The caller should apply the returned state to the sequencer.
     */
    undo() {
        if (!this.canUndo()) return null;

        // Move current state onto the redo stack
        this._redo.push(this._current);

        // Pop the most recent history entry and make it current
        this._current = this._history.pop();

        return _deepClone(this._current);
    }

    /**
     * Step forward (re-apply a previously undone action).
     * Returns the next state snapshot, or null if nothing to redo.
     */
    redo() {
        if (!this.canRedo()) return null;

        // Move current state back onto the history stack
        this._history.push(this._current);

        // Pop the most recently undone state and make it current
        this._current = this._redo.pop();

        return _deepClone(this._current);
    }

    /** @returns {boolean} true if there is at least one state to undo to. */
    canUndo() {
        return this._history.length > 0;
    }

    /** @returns {boolean} true if there is at least one state to redo. */
    canRedo() {
        return this._redo.length > 0;
    }

    /** Reset all history. */
    clear() {
        this._history.length = 0;
        this._redo.length = 0;
        this._current = null;
    }
}

// ── Internal helpers ───────────────────────────────────────────

/**
 * Deep-clone a plain state object via structured clone.
 * Falls back to JSON round-trip for environments without structuredClone
 * (shouldn't be needed in modern browsers, but keeps things safe).
 *
 * The state is expected to be plain JSON-serializable data
 * (objects, arrays, numbers, strings, booleans, null) — no
 * functions, DOM nodes, or circular references.
 */
function _deepClone(obj) {
    if (typeof structuredClone === 'function') {
        return structuredClone(obj);
    }
    return JSON.parse(JSON.stringify(obj));
}
