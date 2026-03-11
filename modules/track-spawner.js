/**
 * track-spawner.js - Factory for creating headless instrument AudioWorkletNodes.
 *
 * Each spawned track is a new WASM instance of an existing engine type
 * (trio, singer, chords, gesture, poke) connected to its own mixer channel.
 * The worklet module is registered only once per type; subsequent spawns
 * reuse the registration and just instantiate a new AudioWorkletNode.
 */

/** Map of engine type -> { workletPath, wasmPath, processorName } */
const ENGINE_DEFS = {
    trio:    { workletPath: 'worklets/trio-processor.js',          wasmPath: 'wasm/trio.wasm',          processorName: 'trio' },
    singer:  { workletPath: 'worklets/singer-processor.js',        wasmPath: 'wasm/singer.wasm',        processorName: 'singer' },
    chords:  { workletPath: 'worklets/vocal-chords-processor.js',  wasmPath: 'wasm/vocal_chords.wasm',  processorName: 'vocal-chords' },
    gesture: { workletPath: 'worklets/gesture-processor.js',       wasmPath: 'wasm/gesture.wasm',       processorName: 'gesture' },
    poke:    { workletPath: 'worklets/chatter-processor.js',       wasmPath: 'wasm/chatter.wasm',       processorName: 'chatter' },
};

/** Engines that produce sound immediately and need to start suppressed. */
const ALWAYS_ON_TYPES = new Set(['singer', 'chords', 'gesture']);

/** Cache of fetched WASM bytes so we don't re-fetch for each spawn. */
const wasmCache = {};

/** Set of processor names already registered via addModule. */
const registeredProcessors = new Set();

export class TrackSpawner {
    /**
     * @param {AudioContext} audioContext
     * @param {import('./mixer.js').Mixer} mixer
     */
    constructor(audioContext, mixer) {
        this.ctx = audioContext;
        this.mixer = mixer;
        this._spawnCounter = 0;
    }

    /**
     * Mark original engine types as already registered.
     * Call this after the original 5 modules have been init'd.
     * @param {string[]} types - e.g. ['trio','singer','chords','gesture','poke']
     */
    markRegistered(types) {
        for (const type of types) {
            const def = ENGINE_DEFS[type];
            if (def) registeredProcessors.add(def.processorName);
        }
    }

    /**
     * Spawn a new track instance of the given engine type.
     *
     * @param {string} engineType - 'trio' | 'singer' | 'chords' | 'gesture' | 'poke'
     * @returns {Promise<{trackId: string, node: AudioWorkletNode, gainNode: GainNode, engineType: string, isAlwaysOn: boolean}>}
     */
    async spawn(engineType) {
        const def = ENGINE_DEFS[engineType];
        if (!def) throw new Error(`Unknown engine type: ${engineType}`);

        this._spawnCounter++;
        const trackId = `${engineType}_${this._spawnCounter}`;
        const isAlwaysOn = ALWAYS_ON_TYPES.has(engineType);

        // Register the worklet processor if not already done
        if (!registeredProcessors.has(def.processorName)) {
            await this.ctx.audioWorklet.addModule(def.workletPath);
            registeredProcessors.add(def.processorName);
        }

        // Fetch (or use cached) WASM bytes
        if (!wasmCache[engineType]) {
            const resp = await fetch(def.wasmPath);
            wasmCache[engineType] = await resp.arrayBuffer();
        }
        // Each node needs its own copy of the buffer
        const wasmBytes = wasmCache[engineType].slice(0);

        // Create AudioWorkletNode
        const node = new AudioWorkletNode(this.ctx, def.processorName, {
            processorOptions: { wasmBytes }
        });

        // Create mixer channel (start suppressed if always-on)
        const initialGain = isAlwaysOn ? 0 : 0.8;
        const gainNode = this.mixer.createChannel(trackId, initialGain);
        if (isAlwaysOn) {
            this.mixer.channels[trackId].volume = 0.8;
            this.mixer.channels[trackId].muted = true;
        }
        node.connect(gainNode);

        return { trackId, node, gainNode, engineType, isAlwaysOn };
    }

    /**
     * Destroy a spawned track: disconnect node, remove mixer channel.
     * @param {string} trackId
     * @param {AudioWorkletNode} node
     */
    destroy(trackId, node) {
        try { node.disconnect(); } catch (_) {}
        const ch = this.mixer.channels[trackId];
        if (ch) {
            try { ch.gain.disconnect(); } catch (_) {}
            delete this.mixer.channels[trackId];
        }
    }
}

export { ENGINE_DEFS, ALWAYS_ON_TYPES };
