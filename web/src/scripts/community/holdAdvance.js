/** One press advances at most five cards; release cancels all pending movement. */
export class HoldAdvance {
    constructor(step) {
        this.step = step;
        this.timer = null;
        this.generation = 0;
    }

    start() {
        this.stop();
        const generation = this.generation;
        let remaining = 5;
        const advance = async () => {
            if (generation !== this.generation || remaining === 0) return;
            remaining--;
            const moved = await this.step(() => generation === this.generation);
            if (generation !== this.generation || !moved || remaining === 0) return;
            this.timer = setTimeout(advance, 220);
        };
        advance();
    }

    stop() {
        this.generation++;
        clearTimeout(this.timer);
        this.timer = null;
    }
}
