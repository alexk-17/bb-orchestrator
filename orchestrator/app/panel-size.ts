// User preferences are local to the view. Clamp for a small window without
// replacing the wider preference when the window is restored.
export function constrain(value: number, min: number, max: number) {
  return Math.max(min, Math.min(Math.max(min, max), Math.round(Number.isFinite(value) ? value : min)));
}
export function nextSize(key: string, value: number, min: number, max: number, step: number, horizontal: boolean, reverse: boolean) {
  if (key === "Home") return min;
  if (key === "End") return Math.max(min, max);
  const delta = key === (horizontal ? "ArrowRight" : "ArrowDown") ? 1 : key === (horizontal ? "ArrowLeft" : "ArrowUp") ? -1 : 0;
  return delta ? constrain(value + (reverse ? -1 : 1) * delta * step, min, max) : undefined;
}
