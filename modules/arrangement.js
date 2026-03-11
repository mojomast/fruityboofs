/**
 * arrangement.js — Song arrangement timeline for Fruity Boofs.
 *
 * DOM-based horizontal timeline of pattern clips.
 * Users can add, remove, reorder, and set repeat counts.
 * Arrangement data is JSON-serializable for project save/load.
 */

const CLIP_COLORS = ['#00d4aa', '#ff8844', '#4488ff', '#dd44ff', '#ffdd44'];

export class ArrangementView {
    constructor({ container, patterns, onChange }) {
        this.container = container;
        this.patterns = patterns ?? [];
        this.onChange = onChange ?? (() => {});
        this.clips = [];
        this.selectedIndex = -1;
        this.highlightIndex = -1;
        this._dragIdx = -1;

        this._buildShell();
        this.render();
    }

    // ── Data API ────────────────────────────────────

    getArrangement() {
        return this.clips.map(c => ({ ...c }));
    }

    setArrangement(arr) {
        this.clips = (arr || []).map(c => ({
            patternIndex: c.patternIndex ?? 0,
            repeats: c.repeats ?? 1,
        }));
        this.selectedIndex = -1;
        this.render();
    }

    clear() {
        this.clips = [];
        this.selectedIndex = -1;
        this.render();
        this.onChange(this.getArrangement());
    }

    updatePatterns(patterns) {
        this.patterns = patterns;
        this.render();
    }

    highlightClip(index) {
        this.highlightIndex = index;
        this._updateHighlight();
    }

    clearHighlight() {
        this.highlightIndex = -1;
        this._updateHighlight();
    }

    // ── Shell DOM ───────────────────────────────────

    _buildShell() {
        this.container.innerHTML = '';

        this._timeline = document.createElement('div');
        this._timeline.className = 'arr-timeline';

        this._addBtn = document.createElement('button');
        this._addBtn.className = 'arr-add-btn';
        this._addBtn.textContent = '+';
        this._addBtn.title = 'Add pattern clip';
        this._addBtn.addEventListener('click', () => this._showAddMenu());

        this._addMenu = document.createElement('div');
        this._addMenu.className = 'arr-add-menu hidden';

        // Toolbar
        this._toolbar = document.createElement('div');
        this._toolbar.className = 'arr-toolbar hidden';

        const repMinus = document.createElement('button');
        repMinus.textContent = '-';
        repMinus.title = 'Decrease repeats';
        repMinus.addEventListener('click', () => this._adjustRepeats(-1));

        this._repLabel = document.createElement('span');
        this._repLabel.className = 'arr-rep-label';

        const repPlus = document.createElement('button');
        repPlus.textContent = '+';
        repPlus.title = 'Increase repeats';
        repPlus.addEventListener('click', () => this._adjustRepeats(1));

        const delBtn = document.createElement('button');
        delBtn.textContent = 'X';
        delBtn.title = 'Remove clip';
        delBtn.className = 'arr-del-btn';
        delBtn.addEventListener('click', () => this._deleteSelected());

        this._toolbar.append(repMinus, this._repLabel, repPlus, delBtn);

        this.container.append(this._toolbar, this._timeline, this._addBtn, this._addMenu);

        // Close add menu on outside click
        document.addEventListener('click', (e) => {
            if (!this._addBtn.contains(e.target) && !this._addMenu.contains(e.target)) {
                this._addMenu.classList.add('hidden');
            }
        });
    }

    // ── Rendering ───────────────────────────────────

    render() {
        this._timeline.innerHTML = '';

        this.clips.forEach((clip, i) => {
            const el = document.createElement('div');
            el.className = 'arr-clip';
            if (i === this.selectedIndex) el.classList.add('selected');
            if (i === this.highlightIndex) el.classList.add('playing');
            el.draggable = true;

            const color = CLIP_COLORS[clip.patternIndex % CLIP_COLORS.length];
            el.style.borderColor = color;
            el.style.background = color + '20';

            const pat = this.patterns[clip.patternIndex];
            const name = pat?.name ?? `P${clip.patternIndex + 1}`;
            el.innerHTML = `<span class="arr-clip-name">${name}</span>` +
                (clip.repeats > 1 ? `<span class="arr-clip-rep">x${clip.repeats}</span>` : '');

            el.addEventListener('click', (e) => {
                e.stopPropagation();
                this.selectedIndex = (this.selectedIndex === i) ? -1 : i;
                this.render();
            });

            // Drag support
            el.addEventListener('dragstart', (e) => {
                this._dragIdx = i;
                e.dataTransfer.effectAllowed = 'move';
                el.classList.add('dragging');
            });
            el.addEventListener('dragend', () => {
                this._dragIdx = -1;
                el.classList.remove('dragging');
            });
            el.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                el.classList.add('drag-over');
            });
            el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
            el.addEventListener('drop', (e) => {
                e.preventDefault();
                el.classList.remove('drag-over');
                if (this._dragIdx >= 0 && this._dragIdx !== i) {
                    const [moved] = this.clips.splice(this._dragIdx, 1);
                    this.clips.splice(i, 0, moved);
                    this.selectedIndex = i;
                    this.render();
                    this.onChange(this.getArrangement());
                }
            });

            this._timeline.appendChild(el);
        });

        this._updateToolbar();
    }

    _updateHighlight() {
        const clips = this._timeline.querySelectorAll('.arr-clip');
        clips.forEach((el, i) => {
            el.classList.toggle('playing', i === this.highlightIndex);
        });
    }

    _updateToolbar() {
        if (this.selectedIndex >= 0 && this.selectedIndex < this.clips.length) {
            this._toolbar.classList.remove('hidden');
            const clip = this.clips[this.selectedIndex];
            this._repLabel.textContent = `x${clip.repeats}`;
        } else {
            this._toolbar.classList.add('hidden');
        }
    }

    // ── Actions ─────────────────────────────────────

    _showAddMenu() {
        this._addMenu.innerHTML = '';
        this.patterns.forEach((pat, i) => {
            const btn = document.createElement('button');
            btn.textContent = pat.name;
            btn.addEventListener('click', () => {
                this.clips.push({ patternIndex: i, repeats: 1 });
                this._addMenu.classList.add('hidden');
                this.render();
                this.onChange(this.getArrangement());
            });
            this._addMenu.appendChild(btn);
        });
        this._addMenu.classList.toggle('hidden');
    }

    _adjustRepeats(delta) {
        if (this.selectedIndex < 0) return;
        const clip = this.clips[this.selectedIndex];
        clip.repeats = Math.max(1, clip.repeats + delta);
        this.render();
        this.onChange(this.getArrangement());
    }

    _deleteSelected() {
        if (this.selectedIndex < 0) return;
        this.clips.splice(this.selectedIndex, 1);
        this.selectedIndex = -1;
        this.render();
        this.onChange(this.getArrangement());
    }
}
