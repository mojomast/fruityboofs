/**
 * singer.js - Vocal tract sculptor with direct parameter control.
 * Exposes pitch, shape, aspiration, noise floor, velum, tract length,
 * and 8 vocal tract region widths. Includes preset system + JSON import/export.
 */

const PRESETS = {
    "Neutral": {
        pitch: 65, shape: 0.4, aspiration: 0.03, noise_floor: 0.01,
        velum: 0.0, tract_length: 13.0,
        regions: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]
    },
    "Ahh": {
        pitch: 60, shape: 0.5, aspiration: 0.02, noise_floor: 0.01,
        velum: 0.0, tract_length: 14.0,
        regions: [1.2, 1.0, 0.8, 0.3, 0.3, 0.8, 1.5, 2.0]
    },
    "Eee": {
        pitch: 67, shape: 0.35, aspiration: 0.02, noise_floor: 0.01,
        velum: 0.0, tract_length: 12.0,
        regions: [0.4, 0.3, 0.3, 1.2, 1.5, 1.0, 0.3, 0.2]
    },
    "Ooh": {
        pitch: 55, shape: 0.5, aspiration: 0.01, noise_floor: 0.01,
        velum: 0.0, tract_length: 16.0,
        regions: [0.3, 0.3, 0.5, 0.8, 1.0, 0.8, 0.4, 0.2]
    },
    "Nasal": {
        pitch: 62, shape: 0.4, aspiration: 0.05, noise_floor: 0.02,
        velum: 2.0, tract_length: 13.0,
        regions: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]
    },
    "Whisper": {
        pitch: 70, shape: 0.3, aspiration: 0.8, noise_floor: 0.3,
        velum: 0.0, tract_length: 13.0,
        regions: [0.6, 0.4, 0.3, 0.5, 0.7, 0.9, 1.2, 1.0]
    },
    "Deep": {
        pitch: 36, shape: 0.6, aspiration: 0.02, noise_floor: 0.01,
        velum: 0.0, tract_length: 20.0,
        regions: [0.8, 0.7, 0.6, 0.5, 0.5, 0.6, 0.8, 1.0]
    },
    "High": {
        pitch: 82, shape: 0.3, aspiration: 0.03, noise_floor: 0.01,
        velum: 0.0, tract_length: 9.0,
        regions: [0.3, 0.4, 0.5, 0.8, 1.0, 0.8, 0.5, 0.3]
    },
};

class SingerWorkletNode extends AudioWorkletNode {
    constructor(context, options) {
        super(context, 'singer', { processorOptions: options });
        this.data = {
            pitch: 65, shape: 0.4, aspiration: 0.03, noise_floor: 0.01,
            velum: 0.0, tract_length: 13.0,
            regions: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]
        };
    }
    setPitch(v)      { this.data.pitch = +v; this.port.postMessage({ type: "pitch", data: +v }); }
    setShape(v)      { this.data.shape = +v; this.port.postMessage({ type: "shape", data: +v }); }
    setAspiration(v) { this.data.aspiration = +v; this.port.postMessage({ type: "aspiration", data: +v }); }
    setNoiseFloor(v) { this.data.noise_floor = +v; this.port.postMessage({ type: "noise_floor", data: +v }); }
    setVelum(v)      { this.data.velum = +v; this.port.postMessage({ type: "velum", data: +v }); }
    setLength(v)     { this.data.tract_length = +v; this.port.postMessage({ type: "length", data: +v }); }
    setRegion(i, v)  { this.data.regions[i - 1] = +v; this.port.postMessage({ type: "regset", region: i, value: +v }); }
}

export class SingerModule {
    constructor(audioContext, gainNode) {
        this.ctx = audioContext;
        this.gainNode = gainNode;
        this.node = null;
        this.sliders = {};
        this.regionSliders = [];
    }

    async init() {
        await this.ctx.audioWorklet.addModule('worklets/singer-processor.js');
        const wasmFile = await fetch('wasm/singer.wasm');
        const wasmBuffer = await wasmFile.arrayBuffer();
        this.node = new SingerWorkletNode(this.ctx, { wasmBytes: wasmBuffer });
        this.node.connect(this.gainNode);
        this._buildUI();
    }

    _bindSlider(id, valId, setter) {
        const slider = document.getElementById(id);
        const output = document.getElementById(valId);
        slider.addEventListener('input', (e) => {
            output.textContent = e.target.value;
            if (this.node) setter(e.target.value);
        });
        this.sliders[id] = { slider, output, setter };
    }

    _setSliderValue(id, value) {
        const s = this.sliders[id];
        if (!s) return;
        s.slider.value = value;
        s.output.textContent = value;
        s.setter(value);
    }

    _buildUI() {
        // Bind glottal controls
        this._bindSlider('singer-pitch', 'singer-pitch-val', (v) => this.node.setPitch(v));
        this._bindSlider('singer-shape', 'singer-shape-val', (v) => this.node.setShape(v));
        this._bindSlider('singer-aspiration', 'singer-aspiration-val', (v) => this.node.setAspiration(v));
        this._bindSlider('singer-noisefloor', 'singer-noisefloor-val', (v) => this.node.setNoiseFloor(v));
        this._bindSlider('singer-velum', 'singer-velum-val', (v) => this.node.setVelum(v));
        this._bindSlider('singer-length', 'singer-length-val', (v) => this.node.setLength(v));

        // Build region sliders
        const container = document.getElementById('region-sliders');
        for (let i = 1; i <= 8; i++) {
            const row = document.createElement('div');
            row.className = 'slider-row';
            const label = document.createElement('label');
            label.textContent = `R${i}`;
            const slider = document.createElement('input');
            Object.assign(slider, { type: 'range', min: '0', max: '4', step: '0.001', value: '0.5' });
            slider.id = `singer-region-${i}`;
            const output = document.createElement('output');
            output.id = `singer-region-${i}-val`;
            output.textContent = '0.5';
            const regionIdx = i;
            slider.addEventListener('input', (e) => {
                output.textContent = (+e.target.value).toFixed(2);
                if (this.node) this.node.setRegion(regionIdx, e.target.value);
            });
            row.append(label, slider, output);
            container.appendChild(row);
            this.regionSliders.push({ slider, output });
        }

        // Build preset buttons
        this._buildPresets();

        // Import/Export
        document.getElementById('singer-export').addEventListener('click', () => {
            if (this.node) {
                document.getElementById('singer-json').value = JSON.stringify(this.node.data, null, 2);
            }
        });
        document.getElementById('singer-import').addEventListener('click', () => {
            this._loadPresetData(JSON.parse(document.getElementById('singer-json').value));
        });
    }

    _buildPresets() {
        const container = document.getElementById('singer-preset-btns');
        let activeBtn = null;
        for (const [name, data] of Object.entries(PRESETS)) {
            const btn = document.createElement('button');
            btn.textContent = name;
            btn.addEventListener('click', () => {
                this._loadPresetData(data);
                if (activeBtn) activeBtn.classList.remove('active');
                btn.classList.add('active');
                activeBtn = btn;
            });
            container.appendChild(btn);
        }
    }

    _loadPresetData(data) {
        if (!this.node) return;
        if (data.pitch != null) this._setSliderValue('singer-pitch', data.pitch);
        if (data.shape != null) this._setSliderValue('singer-shape', data.shape);
        if (data.aspiration != null) this._setSliderValue('singer-aspiration', data.aspiration);
        if (data.noise_floor != null) this._setSliderValue('singer-noisefloor', data.noise_floor);
        if (data.velum != null) this._setSliderValue('singer-velum', data.velum);
        if (data.tract_length != null) this._setSliderValue('singer-length', data.tract_length);
        if (data.regions) {
            const n = Math.min(data.regions.length, 8);
            for (let i = 0; i < n; i++) {
                const rs = this.regionSliders[i];
                rs.slider.value = data.regions[i];
                rs.output.textContent = (+data.regions[i]).toFixed(2);
                this.node.setRegion(i + 1, data.regions[i]);
            }
        }
    }
}
