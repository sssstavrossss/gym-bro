// The screens a sheet's ← goes back through, and what was open over each one (README *Logging a workout*). Opening
// another screen puts the one left on the trail with what each layer over it held (the picker and its filters), so
// going back brings it back as it was left, not just the screen under it. Layers sign up with `keep`; each saves its
// own part, or null when it isn't open. The trail knows nothing of the layers: a new one only signs up.

/** One layer's part: what to save when its screen is left, and how to open it again from that. */
export interface Keeper<T> {
  save(): T | null;
  restore(saved: T): void;
}

/** A screen left, and what its layers held then, by the name each signed up with. */
export interface TrailStep<S> {
  screen: S;
  kept: Record<string, unknown>;
}

export class ScreenTrail<S> {
  /** Latest last. */
  steps: TrailStep<S>[] = [];
  private keepers = new Map<string, Keeper<unknown>>();

  /** A layer signs up; the function it gets back takes it off (once it can't be open any more). */
  keep<T>(name: string, keeper: Keeper<T>): () => void {
    this.keepers.set(name, keeper as Keeper<unknown>);
    return () => {
      if (this.keepers.get(name) === keeper) this.keepers.delete(name);
    };
  }

  /** `screen` is being left for another: it goes on the trail with what its layers hold. */
  leave(screen: S): void {
    const kept: Record<string, unknown> = {};
    for (const [name, keeper] of this.keepers) {
      const saved = keeper.save();
      if (saved != null) kept[name] = saved;
    }
    this.steps.push({ screen, kept });
  }

  /** One step back: the screen to show, with its layers already opened again; undefined with nothing behind. */
  back(): S | undefined {
    const step = this.steps.pop();
    if (!step) return undefined;
    for (const [name, saved] of Object.entries(step.kept)) this.keepers.get(name)?.restore(saved);
    return step.screen;
  }

  /** Where ← would go. */
  get last(): TrailStep<S> | undefined {
    return this.steps[this.steps.length - 1];
  }

  /** Done on a screen (an exercise picked, a swap made): nothing behind it. */
  clear(): void {
    this.steps = [];
  }
}
