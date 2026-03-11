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

This is a static site. No build tools, no npm, no bundler.

**AudioWorklet requires HTTPS** (or localhost). Use the included HTTPS server:

```bash
cd /home/mojo/projects/soundussy
python3 serve.py            # Serves on https://localhost:8460
```

Or serve from localhost with any HTTP server:

```bash
python3 -m http.server 8080
# Then open http://localhost:8080
```

If accessing over the network (e.g. Tailscale), you **must** use `serve.py` (HTTPS). Plain HTTP from a non-localhost address will break AudioWorklet and you'll get no sound.

## Features

### Step Sequencer
- 5 core track rows (Trio, Singer, Chords, Gesture, Poke) with 16/32/64 step grid
- **Unlimited dynamic tracks** -- spawn new instances of any engine via "+ Add Track"
- Click cells to toggle steps on/off
- Per-track Mute, Solo, and Volume controls with VU meters
- Visual playhead highlighting during playback
- Clear pattern and randomize buttons for quick creation

### Piano Rolls
Each pitched instrument has a canvas-based piano roll for per-step note editing:
- **Trio Pitch Roll** -- 13 rows (pitch steps 0-12). Click to place/erase notes. Drag to paint runs.
- **Singer Pitch Roll** -- MIDI notes C2-C6 (36-84). Black/white key shading. Sets pitch per step.
- **Chord Sequence Roll** -- One row per chord voicing (I, ii, IV, V, vi, Oct variants). Sets chord per step.
- **Spawned track rolls** -- Dynamic tracks get their own collapsible piano rolls matching their engine type.

Piano roll controls:
- **Left-click** a cell to place a note
- **Click an existing note** to toggle it off
- **Right-click** to erase
- **Drag** across cells to paint multiple notes
- Playhead column highlights during playback
- Edits sync bidirectionally with the step grid at the top

### Automation Lanes
Breakpoint envelope editors for per-step parameter control:
- **Trio** -- Timbre, Pitch
- **Singer** -- Shape, Aspiration, Velum, Noise Floor, Tract Length
- **Chords** -- Base Note
- **Gesture** -- Tempo
- Spawned tracks get their own collapsible automation lanes
- Click to add breakpoints, drag to move, right-click to delete
- Linear interpolation between breakpoints, dispatched to engines in real-time

### Song Arrangement
- Timeline of pattern clips for full song structures
- Add patterns, set repeat counts, drag to reorder
- Arrangement playback mode -- plays through clips sequentially
- Saved/loaded with project data

### Waveform / Spectrum Visualizer
- Master bus waveform and frequency spectrum display
- Toggle between modes with a single click
- HiDPI canvas rendering

### Undo / Redo
- Full undo/redo history (50 entries) for step and automation edits
- Keyboard shortcuts: Ctrl+Z (undo), Ctrl+Shift+Z / Ctrl+Y (redo)
- Toolbar buttons in the sequencer bar

### Instrument Panel Sharing
- Click a spawned track's name to control it with the parent engine's panel
- XY pad, sliders, chord grid all re-target to the selected track
- MIDI input follows the selected target
- Visual "Controlling: Track N" badge on the panel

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
- Full state persistence: BPM, volumes, mutes, pattern data (including piano roll notes)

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
| Ctrl+Z | Undo |
| Ctrl+Shift+Z / Ctrl+Y | Redo |

## The 5 Engines

### Trio (XY Pad + Pitch Roll)
3-part harmony singing synthesizer. Drag on the XY pad for live control, or draw notes in the pitch roll for sequenced playback:
- **X axis / Pitch Roll** - Pitch across 13 chromatic steps
- **Y axis** - Vocal shape/timbre

### Singer (Vocal Tract Sculptor + Pitch Roll)
Physical model of the vocal tract with direct parameter control:
- Pitch, Shape, Aspiration, Noise Floor, Velum, Tract Length
- 8 region widths (R1-R8) modeling the tract cross-section
- Presets: Neutral, Ahh, Eee, Ooh, Nasal, Whisper, Deep, High
- Piano roll for per-step MIDI pitch sequencing (C2-C6)

### Vocal Chords (4-Voice Choir + Chord Sequence Roll)
4-voice vocal ensemble with 12 chord voicings (I, ii, IV, V, vi, octave spreads) transposable via base note. Chord sequence roll for per-step chord changes.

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
  serve.py                  # HTTPS dev server (self-signed cert)

  modules/
    transport.js            # Master clock, BPM, lookahead scheduler
    sequencer.js            # Pattern data model, step dispatch
    project.js              # Save/load (localStorage + JSON files)
    midi-input.js           # Web MIDI API routing
    mixer.js                # GainNode routing (master + per-channel)
    piano-roll.js           # Reusable canvas piano roll component
    automation-lane.js      # Breakpoint envelope editor
    track-spawner.js        # Factory for spawning additional instrument instances
    visualizer.js           # Waveform/spectrum master bus display
    undo.js                 # Undo/redo history manager
    arrangement.js          # Song arrangement timeline of pattern clips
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
6. **Piano rolls** provide per-step pitch/chord editing, synced bidirectionally with the sequencer data model
7. All outputs route through per-channel GainNodes -> master GainNode -> destination
8. Singer, Chords, and Gesture start muted (they produce sound immediately on init) -- unmute via M button

## Browser Support

Requires a modern browser with Web Audio API, AudioWorklet, and WebAssembly. Tested in Chrome and Firefox. **Must be served over HTTPS** (or localhost) for AudioWorklet to function.

## Credits

**All vocal synthesis DSP code and WASM binaries by [Paul Batchelor](https://github.com/PaulBatchelor).** Original demos at [pbat.ch/recurse/demos](https://pbat.ch/recurse/demos/). This project takes Paul's incredible work and wraps it in a sequencer/DAW frontend. We didn't write a single line of DSP -- that's all Paul.

## License

The WASM binaries are sourced from Paul Batchelor's public demos. The JavaScript frontend in this repository is provided as-is. Please respect the original author's work.
