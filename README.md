# FRUITY BOOFS

A browser-based DAW (Digital Audio Workstation) built around 5 WASM-powered vocal synthesis engines. Step-sequence formants, sculpt vowels, stack harmonics, and poke a little guy who laughs -- all in your browser.

## A love letter to Paul Batchelor

**None of this would be possible without [Paul Batchelor](https://github.com/PaulBatchelor).**

Every single DSP engine in this project -- the vocal tract models, the glottal pulse generators, the gesture synthesis, the chatter engine -- all of it is Paul's work. The WASM binaries were ripped straight from his demo page at [pbat.ch/recurse/demos](https://pbat.ch/recurse/demos/) before we'd even seen his GitHub. We just found the demos, thought "holy shit these are incredible", and started wiring them together.

Paul built these during his time at the Recurse Center using his own [Sndkit](https://pbat.ch/sndkit/) DSP toolkit. The algorithms include physical models of the human vocal tract, phase-locked gesture synthesis, and glottal pulse shaping -- serious signal processing research turned into playable instruments.

We love you, Paul. Thank you for putting this stuff on the internet.

- Paul's GitHub: [github.com/PaulBatchelor](https://github.com/PaulBatchelor)
- Paul's site: [pbat.ch](https://pbat.ch)
- Original demos: [pbat.ch/recurse/demos](https://pbat.ch/recurse/demos/)
- Sndkit: [pbat.ch/sndkit](https://pbat.ch/sndkit/)

## Quick Start

This is a static site. No build tools, no npm, no bundler. Serve it with any HTTP server:

```bash
python3 -m http.server 8080
# Then open http://localhost:8080
```

**Important:** Must be served over HTTP(S) -- `file://` won't work because AudioWorklet and WASM require it.

## Features

### Step Sequencer
- 5 track rows (Trio, Singer, Chords, Gesture, Poke) with 16/32/64 step grid
- Click cells to toggle steps on/off
- Per-track Mute, Solo, and Volume controls
- Visual playhead highlighting during playback
- Clear pattern and randomize buttons for quick creation

### Transport
- Master BPM control (40-200), synced to Gesture module
- Play/Stop with sample-accurate Web Audio scheduling
- Position display (bar.beat.step)
- Configurable step count (16, 32, 64)

### Project Save/Load
- **Autosave** to localStorage on every change
- **Named save slots** via Save/Load dialog
- **File export** as `.fruityboofs.json`
- **File import** from JSON
- Full state persistence: BPM, volumes, mutes, pattern data

### MIDI Input
- Web MIDI API integration
- Automatically routes to selected instrument tab
- Per-engine MIDI mapping (see Keyboard & MIDI section below)

### Keyboard Shortcuts
| Key | Action |
|-----|--------|
| Space | Play / Stop |
| 1-5 | Switch instrument tab |
| Ctrl+S | Quick save |

## The 5 Engines

### Trio (XY Pad)
3-part harmony singing synthesizer. Drag on the XY pad:
- **X axis** - Pitch across 13 chromatic steps
- **Y axis** - Vocal shape/timbre

### Singer (Vocal Tract Sculptor)
Physical model of the vocal tract with direct parameter control:
- Pitch, Shape, Aspiration, Noise Floor, Velum, Tract Length
- 8 region widths (R1-R8) modeling the tract cross-section
- Presets: Neutral, Ahh, Eee, Ooh, Nasal, Whisper, Deep, High

### Vocal Chords (4-Voice Choir)
4-voice vocal ensemble with 12 chord voicings (I, ii, IV, V, vi, octave spreads) transposable via base note.

### Gesture (Tom's Diner)
Gesture synthesis performing "Tom's Diner" by Suzanne Vega on loop. Tempo slider stretches/squashes timing in real-time via phase-locked loop.

### Poke (Chatter)
A bouncy little fella who laughs when you poke him. Mouth shape interpolation driven by the WASM engine's internal state.

## Architecture

```
soundussy/
  index.html                # DAW shell (single page)
  style.css                 # Dark theme + DAW layout
  app.js                    # Entry point - wires everything together

  modules/
    transport.js            # Master clock, BPM, lookahead scheduler
    sequencer.js            # Pattern data model, step dispatch
    project.js              # Save/load (localStorage + JSON files)
    midi-input.js           # Web MIDI API routing
    mixer.js                # GainNode routing (master + per-channel)
    trio.js                 # XY pad + TrioWorkletNode
    singer.js               # Slider UI + presets + SingerWorkletNode
    chords.js               # Chord grid + VocalChordsWorkletNode
    gesture.js              # Tempo control + GestureWorkletNode
    poke.js                 # Canvas character + ChatterWorkletNode

  worklets/                 # AudioWorkletProcessors (audio thread)
  wasm/                     # Paul Batchelor's DSP engines (compiled C)
```

### How It Works

1. **WASM binaries** contain the DSP (vocal tract physical models, written in C by Paul Batchelor)
2. **AudioWorkletProcessors** run in the audio thread, instantiate WASM, call `process()` every 128 samples
3. **Module classes** manage UI and send `postMessage` to worklets
4. **Transport** uses the Web Audio lookahead scheduler pattern (25ms setInterval, 100ms lookahead)
5. **Sequencer** dispatches step data to engine worklet nodes on each transport tick
6. All outputs route through per-channel GainNodes -> master GainNode -> destination

## Browser Support

Requires a modern browser with Web Audio API, AudioWorklet, and WebAssembly. Tested in Chrome and Firefox.

## Credits

**All vocal synthesis DSP code and WASM binaries by [Paul Batchelor](https://github.com/PaulBatchelor).** Original demos at [pbat.ch/recurse/demos](https://pbat.ch/recurse/demos/). This project takes Paul's incredible work and wraps it in a sequencer/DAW frontend. We didn't write a single line of DSP -- that's all Paul.

## License

The WASM binaries are sourced from Paul Batchelor's public demos. The JavaScript frontend in this repository is provided as-is. Please respect the original author's work.
