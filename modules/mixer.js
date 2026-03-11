/**
 * mixer.js - Central audio routing and gain management.
 * Creates a GainNode per module + a master gain, all into destination.
 * Includes AnalyserNodes for VU metering.
 */

export class Mixer {
    constructor(audioContext) {
        this.ctx = audioContext;
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.7;
        this.master.connect(this.ctx.destination);
        this.channels = {};

        // Master analyser for waveform display
        this.masterAnalyser = this.ctx.createAnalyser();
        this.masterAnalyser.fftSize = 256;
        this.master.connect(this.masterAnalyser);
    }

    /** Create a named channel with its own gain node. Returns the GainNode. */
    createChannel(name, initialVolume = 0.8) {
        const gain = this.ctx.createGain();
        gain.gain.value = initialVolume;
        gain.connect(this.master);

        // Per-channel analyser for VU metering
        const analyser = this.ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        gain.connect(analyser);

        this.channels[name] = { gain, analyser, muted: false, suppressed: false, volume: initialVolume };
        return gain;
    }

    /** Get the peak level (0-1) for a channel. */
    getChannelLevel(name) {
        const ch = this.channels[name];
        if (!ch?.analyser) return 0;
        const data = new Uint8Array(ch.analyser.frequencyBinCount);
        ch.analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i] - 128) / 128;
            if (v > peak) peak = v;
        }
        return peak;
    }

    /** Get the peak level (0-1) for the master bus. */
    getMasterLevel() {
        const data = new Uint8Array(this.masterAnalyser.frequencyBinCount);
        this.masterAnalyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i] - 128) / 128;
            if (v > peak) peak = v;
        }
        return peak;
    }

    setMasterVolume(value) {
        this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
    }

    setChannelVolume(name, value) {
        const ch = this.channels[name];
        if (!ch) return;
        ch.volume = value;
        if (!ch.muted && !ch.suppressed) {
            ch.gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
        }
    }

    toggleMute(name) {
        const ch = this.channels[name];
        if (!ch) return false;
        ch.muted = !ch.muted;
        const target = (ch.muted || ch.suppressed) ? 0 : ch.volume;
        ch.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
        return ch.muted;
    }

    isMuted(name) {
        return this.channels[name]?.muted ?? false;
    }

    /**
     * Suppress a channel for playback (transport stopped).
     * Sets gain to 0 but does NOT change the user-facing muted flag.
     * Only affects channels that are currently unmuted.
     */
    suppressChannel(name) {
        const ch = this.channels[name];
        if (!ch) return;
        ch.suppressed = true;
        ch.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }

    /**
     * Unsuppress a channel when playback resumes.
     * Restores gain to stored volume (unless the user has it muted).
     */
    unsuppressChannel(name) {
        const ch = this.channels[name];
        if (!ch) return;
        ch.suppressed = false;
        if (!ch.muted) {
            ch.gain.gain.setTargetAtTime(ch.volume, this.ctx.currentTime, 0.02);
        }
    }

    /**
     * Suppress all channels that are "always-on" (produce sound even when idle).
     * @param {string[]} alwaysOnNames - array of channel names to suppress
     */
    suppressAlwaysOn(alwaysOnNames) {
        for (const name of alwaysOnNames) this.suppressChannel(name);
    }

    /**
     * Unsuppress all channels that were suppressed for transport stop.
     * @param {string[]} alwaysOnNames - array of channel names to unsuppress
     */
    unsuppressAlwaysOn(alwaysOnNames) {
        for (const name of alwaysOnNames) this.unsuppressChannel(name);
    }
}
