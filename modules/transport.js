/**
 * Transport — master clock for Fruity Boofs DAW.
 * Uses the Web Audio lookahead scheduler pattern:
 * a main-thread setInterval (~25ms) schedules events
 * slightly ahead via audioContext.currentTime + lookahead.
 */

const LOOKAHEAD_MS = 25;        // setInterval period (ms)
const LOOKAHEAD_SEC = 0.1;      // how far ahead to schedule (seconds)
const MIN_BPM = 40;
const MAX_BPM = 200;
const VALID_STEP_COUNTS = [16, 32, 64];

export class Transport {
  /** @param {AudioContext} audioContext */
  constructor(audioContext) {
    this._ctx = audioContext;

    // Tempo & time signature
    this._bpm = 120;
    this._numerator = 4;          // beats per bar
    this._denominator = 4;        // beat unit
    this._stepCount = 16;         // steps per loop

    // Playback state
    this._playing = false;
    this._paused = false;
    this._timerID = null;

    // Position tracking
    this._currentStep = 0;
    this._currentBeat = 0;
    this._currentBar = 0;
    this._nextStepTime = 0;       // audioContext time of the next step

    // Callback registries
    this._onStep = [];
    this._onBeat = [];
    this._onBar = [];
    this._onStop = [];
    this._onPositionChange = [];

    // Bind the scheduler so we can cleanly attach/detach it
    this._scheduler = this._schedule.bind(this);
  }

  // ── Playback controls ────────────────────────────────────

  play() {
    if (this._playing && !this._paused) return;

    // Resume AudioContext if suspended (browser autoplay policy)
    if (this._ctx.state === 'suspended') this._ctx.resume();

    if (!this._paused) {
      // Fresh start — anchor next step to "now"
      this._currentStep = 0;
      this._currentBeat = 0;
      this._currentBar = 0;
      this._nextStepTime = this._ctx.currentTime;
    }

    this._playing = true;
    this._paused = false;
    this._timerID = setInterval(this._scheduler, LOOKAHEAD_MS);
  }

  /** Stop and reset position to the beginning. */
  stop() {
    this._clearTimer();
    this._playing = false;
    this._paused = false;
    this._currentStep = 0;
    this._currentBeat = 0;
    this._currentBar = 0;
    this._firePositionChange();
    for (const cb of this._onStop) cb();
  }

  pause() {
    if (!this._playing || this._paused) return;
    this._clearTimer();
    this._paused = true;
  }

  // ── Configuration ────────────────────────────────────────

  /** Set tempo, clamped to 40-200 BPM. */
  setBPM(bpm) {
    this._bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, bpm));
  }

  /** Set loop length in steps (16, 32, or 64). */
  setStepCount(count) {
    if (VALID_STEP_COUNTS.includes(count)) this._stepCount = count;
  }

  setTimeSignature(numerator, denominator) {
    this._numerator = numerator;
    this._denominator = denominator;
  }

  // ── Queries ──────────────────────────────────────────────

  getCurrentStep() { return this._currentStep; }
  isPlaying()      { return this._playing && !this._paused; }

  // ── Callback registration ────────────────────────────────

  onStep(cb)           { this._onStep.push(cb); }
  onBeat(cb)           { this._onBeat.push(cb); }
  onBar(cb)            { this._onBar.push(cb); }
  onStop(cb)           { this._onStop.push(cb); }
  onPositionChange(cb) { this._onPositionChange.push(cb); }

  removeStepCallback(cb)  { this._remove(this._onStep, cb); }
  removeBeatCallback(cb)  { this._remove(this._onBeat, cb); }
  removeBarCallback(cb)   { this._remove(this._onBar, cb); }

  /** Remove all onStep callbacks (used when switching between normal / arrangement playback). */
  clearStepCallbacks()    { this._onStep.length = 0; }

  // ── Core scheduler (lookahead pattern) ───────────────────

  /** Called every LOOKAHEAD_MS; schedules steps within the lookahead window. */
  _schedule() {
    const horizon = this._ctx.currentTime + LOOKAHEAD_SEC;

    while (this._nextStepTime < horizon) {
      this._processStep(this._nextStepTime);
      this._advanceStep();
    }
  }

  /** Fire callbacks for the current step and detect beat/bar boundaries. */
  _processStep(time) {
    const step = this._currentStep;
    const stepsPerBeat = this._stepCount / this._numerator;

    // Step callback — every 16th note
    for (const cb of this._onStep) cb(step, time);

    // Beat callback — when step aligns to a beat boundary
    if (step % stepsPerBeat === 0) {
      const beatIndex = (step / stepsPerBeat) | 0;
      for (const cb of this._onBeat) cb(beatIndex, time);

      // Bar callback — first beat of the bar
      if (beatIndex === 0) {
        for (const cb of this._onBar) cb(this._currentBar, time);
      }
    }

    this._firePositionChange();
  }

  /** Advance position by one step and compute the next step's time. */
  _advanceStep() {
    // Duration of one 16th-note step: (60 / bpm) is one beat,
    // divided by 4 gives one 16th note.
    const stepDuration = 60 / this._bpm / 4;
    this._nextStepTime += stepDuration;

    this._currentStep++;

    // Track beat and bar from the step index
    const stepsPerBeat = this._stepCount / this._numerator;
    this._currentBeat = ((this._currentStep / stepsPerBeat) | 0) % this._numerator;

    // Wrap step at loop boundary
    if (this._currentStep >= this._stepCount) {
      this._currentStep = 0;
      this._currentBeat = 0;
      this._currentBar++;
    }
  }

  // ── Position event ───────────────────────────────────────

  _firePositionChange() {
    const pos = {
      bar: this._currentBar,
      beat: this._currentBeat,
      step: this._currentStep,
      bpm: this._bpm,
    };
    for (const cb of this._onPositionChange) cb(pos);
  }

  // ── Helpers ──────────────────────────────────────────────

  _clearTimer() {
    if (this._timerID !== null) {
      clearInterval(this._timerID);
      this._timerID = null;
    }
  }

  _remove(arr, cb) {
    const i = arr.indexOf(cb);
    if (i !== -1) arr.splice(i, 1);
  }
}
