// The step each person last picked on the number wheel, per kind of number (lib/dial.ts presets) or per food on an
// amount's wheel (`foodStepKey`), on this device.
// A private window or blocked storage just means the wheel starts on our step each time.

const key = (id: string) => `gymbro-dial-step:${id}`;

export function rememberedStep(id: string): number | null {
  try {
    const raw = localStorage.getItem(key(id));
    const step = raw == null ? NaN : Number(raw);
    return Number.isFinite(step) && step > 0 ? step : null;
  } catch {
    return null;
  }
}

export function rememberStep(id: string, step: number): void {
  try {
    localStorage.setItem(key(id), String(step));
  } catch {
    /* the step just isn't kept */
  }
}
