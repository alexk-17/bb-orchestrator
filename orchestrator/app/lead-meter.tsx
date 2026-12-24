import { sectionColor } from "./accent.ts";
import type { Projects } from "../contract.ts";
import { leadProgress } from "./lead-progress.ts";

export function LeadMeter({
  project,
  now,
  compact = false,
  accent = compact,
}: {
  project: Projects[number];
  now: number;
  compact?: boolean;
  accent?: boolean;
}) {
  const { title, kind, value, ratio } = leadProgress(project, now);
  const tint =
    kind === "interrupted"
      ? "var(--destructive-text)"
      : kind === "waiting"
        ? "var(--warning)"
        : kind === "run"
          ? "var(--success)"
          : kind === "plan"
            ? "var(--primary)"
            : "var(--muted-foreground)";
  const fill = accent && kind !== "interrupted" && ratio != null ? sectionColor(project.slug, project.monType) : tint;
  const label =
    kind === "run" || kind === "interrupted"
      ? title
      : kind === "last"
        ? "Last plan"
        : kind === "plan"
          ? "Plan"
          : kind === "waiting" && ratio !== null
            ? "Waiting"
            : "";
  const warning = project.summary?.needsYou?.count ? "Needs you" : project.summary?.blockers.length ? "Blocked" : "";
  const status = warning || (kind === "run" || kind === "interrupted" ? title.split(" · ")[0] : label);
  return (
    <span
      data-lead-progress={kind}
      title={title}
      role="img"
      aria-label={title}
      style={{
        display: "flex",
        minWidth: 0,
        flex: compact ? "0 1 72px" : undefined,
        alignItems: "center",
        gap: 6,
        fontSize: compact ? 10 : 12,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {compact && status ? (
        <span className="shrink-0" style={{ color: warning ? "var(--warning-text)" : tint }}>
          {status}
        </span>
      ) : null}
      {!compact && label ? <span className="truncate text-muted-foreground">{label}</span> : null}
      <span
        style={{
          flex: 1,
          minWidth: 18,
          borderRadius: 4,
          overflow: "hidden",
          height: 4,
          background: "color-mix(in srgb, currentColor 14%, transparent)",
        }}
      >
        <span
          style={{
            display: "block",
            height: "100%",
            transition: "width .3s ease",
            width: ratio === null ? "100%" : ratio * 100 + "%",
            background: ratio === null ? "repeating-linear-gradient(115deg," + tint + " 0 2px, transparent 2px 5px)" : fill,
            opacity: ratio === null ? 0.55 : compact && kind === "last" ? 0.76 : 1,
          }}
        />
      </span>
      <span>{value}</span>
    </span>
  );
}
