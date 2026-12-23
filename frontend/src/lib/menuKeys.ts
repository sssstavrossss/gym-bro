/**
 * Where an arrow key moves focus in a menu of `total` items (PopMenu). The items from `grid.start` on are a grid
 * `grid.cols` wide: ← and → step along it, ↑ and ↓ a row. Null when the key doesn't move.
 */
export function menuStep(at: number, key: string, total: number, grid: { start: number; cols: number } | null): number | null {
  const inGrid = grid !== null && at >= grid.start;
  const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
  if (!step || total < 1) return null;
  const across = key === "ArrowLeft" || key === "ArrowRight";
  if (across && !inGrid) return null;
  if (!across && inGrid) {
    const next = at + step * grid.cols;
    // Out of the grid: up to the row over it, down round to the first.
    if (next < grid.start) return grid.start > 0 ? grid.start - 1 : total - 1;
    return next < total ? next : 0;
  }
  return (at + step + total) % total;
}
