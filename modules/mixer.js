/**
 * mixer.js - Central audio routing and gain management.
 * Creates a GainNode per module + a master gain, all into destination.
 */

export class Mixer {
    constructor(audioContext) {
        this.ctx = audioContext;
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.7;
        this.master.connect(this.ctx.destination);
        this.channels = {};
    }

    /** Create a named channel with its own gain node. Returns the GainNode. */
    createChannel(name, initialVolume = 0.8) {
        const gain = this.ctx.createGain();
        gain.gain.value = initialVolume;
        gain.connect(this.master);
        this.channels[name] = { gain, muted: false, volume: initialVolume };
        return gain;
    }

    setMasterVolume(value) {
        this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
    }

    setChannelVolume(name, value) {
        const ch = this.channels[name];
        if (!ch) return;
        ch.volume = value;
        if (!ch.muted) {
            ch.gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
        }
    }

    toggleMute(name) {
        const ch = this.channels[name];
        if (!ch) return false;
        ch.muted = !ch.muted;
        const target = ch.muted ? 0 : ch.volume;
        ch.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
        return ch.muted;
    }

    isMuted(name) {
        return this.channels[name]?.muted ?? false;
    }
}
