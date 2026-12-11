// A static render cannot run ResizeObserver. Supply the measured pane width to its initial rail decision.
export * from "../app/projects-model.ts";
import { isWideRail as measuredWideRail } from "../app/projects-model.ts";
export const isWideRail = (width: number): boolean => measuredWideRail(width || (globalThis as { __renderPaneWidth?: number }).__renderPaneWidth || 0);
