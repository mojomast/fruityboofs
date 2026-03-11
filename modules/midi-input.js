// MIDIInput - Routes Web MIDI to Fruity Boofs vocal synth engines

export class MIDIInput {
  constructor() {
    this._access = null;
    this._target = 'trio';
    this._nodes = {};
    this._chordVoices = [];
    this._callback = null;
    this._onMessage = this._handleMessage.bind(this);
  }

  async init() {
    if (!this.isAvailable()) throw new Error('Web MIDI API not available');
    this._access = await navigator.requestMIDIAccess({ sysex: false });
    this._access.onstatechange = () => this._bindInputs();
    this._bindInputs();
  }

  _bindInputs() {
    for (const input of this._access.inputs.values()) {
      input.onmidimessage = (e) => {
        this._callback?.(e.data);
        this._onMessage(e.data);
      };
    }
  }

  setTarget(name) {
    // Accept both original names and spawned track IDs (e.g. 'singer_1')
    const valid = ['trio', 'singer', 'chords', 'gesture', 'poke'];
    const baseType = name.replace(/_\d+$/, '');
    if (!valid.includes(name) && !valid.includes(baseType)) {
      throw new Error(`Unknown target: ${name}`);
    }
    this._target = name;
    // Map spawned track IDs to their base engine type for routing logic
    this._targetType = valid.includes(name) ? name : baseType;
    if (this._targetType === 'chords') this._chordVoices = [];
  }

  getTarget() { return this._target; }
  getTargetType() { return this._targetType ?? this._target; }

  setModuleNodes(nodes) { this._nodes = nodes; }

  isAvailable() { return !!navigator.requestMIDIAccess; }

  isConnected() {
    if (!this._access) return false;
    return this._access.inputs.size > 0;
  }

  getInputs() {
    if (!this._access) return [];
    return [...this._access.inputs.values()].map((i) => i.name);
  }

  onMIDIMessage(callback) { this._callback = callback; }

  destroy() {
    if (!this._access) return;
    for (const input of this._access.inputs.values()) {
      input.onmidimessage = null;
    }
    this._access.onstatechange = null;
    this._access = null;
    this._nodes = {};
    this._chordVoices = [];
  }

  // --- internal routing ---

  _handleMessage(data) {
    const status = data[0] & 0xf0;
    switch (status) {
      case 0x90: // Note On
        data[2] > 0 ? this._noteOn(data[1], data[2]) : this._noteOff(data[1]);
        break;
      case 0x80: // Note Off
        this._noteOff(data[1]);
        break;
      case 0xb0: // CC
        this._cc(data[1], data[2]);
        break;
      case 0xe0: // Pitch Bend
        this._pitchBend(data[1] | (data[2] << 7));
        break;
    }
  }

  _noteOn(note, velocity) {
    const node = this._nodes[this._target];
    if (!node) return;
    const type = this._targetType ?? this._target;

    switch (type) {
      case 'trio': {
        const x = Math.min(note, 12) / 12;
        const y = velocity / 127;
        node.on();
        node.move(x, y);
        break;
      }
      case 'singer':
        node.setPitch(Math.max(26, Math.min(86, note)));
        break;
      case 'chords': {
        this._chordVoices.push(note);
        if (this._chordVoices.length > 4) this._chordVoices.shift();
        const pad = [...this._chordVoices];
        while (pad.length < 4) pad.push(pad[pad.length - 1]);
        node.port.postMessage({ type: 'chord', data: pad });
        break;
      }
      case 'poke':
        node.poke();
        break;
      // gesture ignores note on
    }
  }

  _noteOff(note) {
    const node = this._nodes[this._target];
    if (!node) return;
    const type = this._targetType ?? this._target;

    switch (type) {
      case 'trio':
        node.off();
        break;
      case 'chords': {
        const i = this._chordVoices.indexOf(note);
        if (i !== -1) this._chordVoices.splice(i, 1);
        const pad = [...this._chordVoices];
        if (pad.length) {
          while (pad.length < 4) pad.push(pad[pad.length - 1]);
          node.port.postMessage({ type: 'chord', data: pad });
        }
        break;
      }
    }
  }

  _cc(controller, value) {
    const node = this._nodes[this._target];
    if (!node) return;
    const norm = value / 127;
    const type = this._targetType ?? this._target;

    switch (type) {
      case 'trio':
        if (controller === 1) node.move(null, norm);
        break;
      case 'singer':
        if (controller === 1) node.setShape(norm);
        else if (controller === 2) node.setAspiration(norm);
        else if (controller === 3) node.setVelum(norm);
        else if (controller === 11) node.setNoiseFloor(norm);
        break;
    }
  }

  _pitchBend(value) {
    const type = this._targetType ?? this._target;
    if (type !== 'gesture') return;
    const node = this._nodes[this._target];
    if (!node) return;
    // Center 8192 -> 120 bpm, full range 60-180 bpm
    const bpm = 60 + ((value / 16383) * 120);
    node.setTempo(bpm);
  }
}
