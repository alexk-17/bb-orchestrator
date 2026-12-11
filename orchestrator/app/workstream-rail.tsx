import type { ReactNode } from "react";
import type { WorkstreamStage } from "../core/workstreams.ts";

export const WORKSTREAM_RAIL = {
  width: 24,
  railX: 12,
  strokeWidth: 1.5,
  dotRadius: 3.25,
  branchStartOffset: 8,
  branchEndX: 23,
} as const;

export function railBranchPath(): string {
  const { railX, branchStartOffset, branchEndX } = WORKSTREAM_RAIL;
  const curveEndX = railX + branchStartOffset;
  return `M ${railX} ${-branchStartOffset} Q ${railX} 0 ${curveEndX} 0 L ${branchEndX} 0`;
}

export const workstreamRailCss = `
[data-ws-list] .ws-grp-body[data-ws-graph="true"] {
  margin-left: 0;
  padding-left: 0;
  padding-top: 2px;
  padding-bottom: 2px;
  gap: 0;
  border-left: 0;
}
[data-ws-list] .ws-graph-item {
  position: relative;
  display: grid;
  grid-template-columns: ${WORKSTREAM_RAIL.width}px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
  --ws-node: var(--sb-idle);
}
[data-ws-list] .ws-graph-item[data-ws-graph-item="scoping"] { --ws-node: var(--sb-scoping); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="planning"] { --ws-node: var(--sb-planning); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="building"] { --ws-node: var(--sb-building); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="in review"] { --ws-node: var(--sb-in-review); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="shipping"] { --ws-node: var(--sb-shipping); }
[data-ws-list] .ws-graph-rail {
  position: relative;
  width: ${WORKSTREAM_RAIL.width}px;
  min-height: 100%;
  overflow: visible;
}
[data-ws-list] .ws-graph-svg {
  position: absolute;
  inset: 0;
  display: block;
  width: ${WORKSTREAM_RAIL.width}px;
  height: 100%;
  overflow: visible;
  z-index: 1;
}
[data-ws-list] .ws-graph-strokes {
  opacity: 0.42;
  fill: none;
  stroke: var(--muted-foreground);
  stroke-width: ${WORKSTREAM_RAIL.strokeWidth};
}
[data-ws-list] .ws-graph-stem {
  stroke-linecap: butt;
}
[data-ws-list] .ws-graph-branch {
  stroke-linecap: round;
}
[data-ws-list] .ws-graph-dot {
  fill: var(--ws-node);
  stroke: var(--background);
  stroke-width: 1.5;
}
[data-ws-list] .ws-graph-glow {
  fill: var(--ws-node);
  opacity: 0.25;
  transform-box: fill-box;
  transform-origin: center;
  pointer-events: none;
}
[data-ws-list] .ws-graph-ring {
  fill: none;
  stroke: var(--ws-node);
  stroke-width: 1.25;
  transform-box: fill-box;
  transform-origin: center;
  pointer-events: none;
}
[data-ws-list] .ws-rail-flow-track {
  position: absolute;
  left: ${WORKSTREAM_RAIL.railX - WORKSTREAM_RAIL.strokeWidth / 2}px;
  top: 0;
  width: ${WORKSTREAM_RAIL.strokeWidth}px;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}
[data-ws-list] .ws-rail-flow-track[data-ws-rail-flow-end="true"] {
  height: 50%;
}
[data-ws-list] .ws-rail-flow-beam {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 46%;
  min-height: 12px;
  border-radius: 9999px;
  background: linear-gradient(180deg, transparent, var(--sb-running, var(--ws-node)), transparent);
  opacity: 0;
  pointer-events: none;
}
[data-ws-list] .ws-graph-flow-bead {
  fill: var(--sb-running, var(--ws-node));
  opacity: 0;
  pointer-events: none;
}
[data-ws-list] .ws-graph-item > .ws-row {
  width: 100%;
  min-width: 0;
}
`;

export function WorkstreamRailRow({
  stage,
  isLast,
  live = false,
  stemFlow = false,
  stemFlowEnd = false,
  children,
}: {
  stage: WorkstreamStage;
  isLast: boolean;
  live?: boolean;
  stemFlow?: boolean;
  stemFlowEnd?: boolean;
  children?: ReactNode;
}) {
  const { width, railX, dotRadius } = WORKSTREAM_RAIL;
  const hasStemFlow = stemFlow || live;
  const endsHere = stemFlowEnd || (!stemFlow && live);
  return (
    <div
      className="ws-graph-item"
      data-ws-graph-item={stage}
      data-ws-graph-last={isLast ? "true" : undefined}
      data-pulse={live ? "live" : undefined}
    >
      <span className="ws-graph-rail" aria-hidden="true">
        <svg className="ws-graph-svg" width={width} aria-hidden="true" data-ws-rail-svg="">
          <g className="ws-graph-strokes">
            <line
              x1={railX}
              y1="0%"
              x2={railX}
              y2={isLast ? "50%" : "100%"}
              className="ws-graph-stem"
              data-ws-rail-stem={isLast ? "end" : "through"}
            />
            <svg x="0" y="50%" width={width} height="1" overflow="visible">
              <path
                d={railBranchPath()}
                className="ws-graph-branch"
                data-ws-rail-branch=""
              />
            </svg>
          </g>
          <svg x="0" y="50%" width={width} height="1" overflow="visible">
            {live ? (
              <>
                <circle
                  cx={0}
                  cy={0}
                  r={1.85}
                  className="ws-graph-flow-bead"
                  data-ws-rail-flow="branch"
                />
                <circle
                  cx={railX}
                  cy={0}
                  r={dotRadius + 2.5}
                  className="ws-graph-glow"
                  data-ws-rail-glow=""
                />
                <circle
                  cx={railX}
                  cy={0}
                  r={dotRadius}
                  className="ws-graph-ring"
                  data-ws-rail-ring=""
                />
              </>
            ) : null}
            <circle
              cx={railX}
              cy={0}
              r={dotRadius}
              className="ws-graph-dot"
              data-ws-rail-dot=""
            />
          </svg>
        </svg>
        {hasStemFlow ? (
          <span
            className="ws-rail-flow-track"
            data-ws-rail-flow="stem"
            data-ws-rail-flow-end={endsHere ? "true" : undefined}
            aria-hidden="true"
          >
            <span className="ws-rail-flow-beam" />
          </span>
        ) : null}
      </span>
      {children}
    </div>
  );
}
