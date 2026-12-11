import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useFoldPresence } from "./motion.ts";
import { defaultSectionOpen, useProjectFold } from "./pr-groups.ts";
import type { StatusKey } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { cn } from "./ui/utils.ts";

export interface FoldSectionProps {
  projectSlug: string;
  sectionId: string;
  title: ReactNode;
  icon?: ReactNode;
  iconStatus?: StatusKey;
  count?: number | null;
  badgeCount?: number | null;
  subtitle?: ReactNode;
  quiet?: boolean;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  phone?: boolean;
  bar?: boolean;
  capped?: boolean;
  variant?: "expand" | "detail";
  className?: string;
  children: ReactNode | (() => ReactNode);
  [data: `data-${string}`]: string | undefined;
}

export const foldBarCss = `
[data-fold-bar="true"] {
  gap: 0;
}
[data-fold-bar="true"] .pe-fold-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
  background: color-mix(in srgb, var(--foreground) 4.5%, var(--background));
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 600;
  color: var(--foreground);
  text-align: start;
  white-space: normal;
}
[data-fold-bar="true"] .pe-fold-bar:hover {
  background: color-mix(in srgb, var(--foreground) 8%, var(--background));
  color: var(--foreground);
}
[data-fold-bar="true"] .pe-fold-bar-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}
[data-fold-bar="true"] .pe-fold-bar .pe-sub {
  margin-left: auto;
  text-align: end;
}
[data-fold-bar="true"] .pe-fold-bar-phone {
  min-height: 44px;
  padding: 8px 8px;
}
[data-fold-bar="true"] .pe-bar-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  margin-left: 11px;
  padding-left: 10px;
  padding-top: 8px;
  padding-bottom: 2px;
  border-left: 2px solid var(--border);
}
[data-fold-bar="true"] .pe-bar-body[data-phone="true"] {
  margin-left: 8px;
  padding-left: 8px;
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"] {
  max-height: min(60vh, 560px);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 4px;
  padding-bottom: 4px;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--muted-foreground) 32%, transparent) transparent;
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"]::-webkit-scrollbar {
  width: 6px;
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"]::-webkit-scrollbar-track {
  background: transparent;
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"]::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--muted-foreground) 30%, transparent);
  border-radius: 9999px;
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"]::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--muted-foreground) 48%, transparent);
}
[data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"][data-phone="true"] {
  max-height: min(55dvh, 480px);
}
@media (max-width: 640px) {
  [data-fold-bar="true"] .pe-bar-body[data-fold-capped="true"] {
    max-height: min(55dvh, 480px);
  }
}
[data-fold-bar="true"] .pe-bar-body[hidden],
[data-fold-bar="true"] .pe-bar-body[data-state="closed"] {
  display: none;
}
@media (pointer: coarse) {
  [data-fold-bar="true"] .pe-fold-bar {
    min-height: 44px;
  }
}
`;

export function FoldSection({
  projectSlug,
  sectionId,
  title,
  icon,
  iconStatus = "idle",
  count,
  badgeCount,
  subtitle,
  quiet = false,
  defaultOpen,
  forceOpen = false,
  phone = false,
  bar = false,
  capped = false,
  variant = "expand",
  className,
  children,
  ...data
}: FoldSectionProps) {
  const initial = defaultOpen ?? (count !== undefined && count !== null ? defaultSectionOpen(count) : true);
  const [persistedOpen, setPersistedOpen] = useProjectFold(projectSlug, sectionId, initial, count);
  const [overrideOpen, setOverrideOpen] = useState(forceOpen);
  useEffect(() => {
    setOverrideOpen(forceOpen);
  }, [forceOpen, projectSlug]);
  const open = persistedOpen || overrideOpen;
  const setOpen = (next: boolean) => {
    setOverrideOpen(false);
    setPersistedOpen(next);
  };
  const label = typeof title === "string" ? title : undefined;
  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef, { phone });
  const content = fold.mounted ? (typeof children === "function" ? children() : children) : null;

  if (variant === "detail") {
    return (
      <Collapsible open={open} onOpenChange={setOpen} asChild>
        <section
          aria-label={label}
          className={cn("flex min-w-0 flex-col gap-2", className)}
          data-fold-section={sectionId}
          data-fold-open={open ? "true" : "false"}
          {...data}
        >
          <h3 className="m-0 min-w-0 text-sm font-semibold">
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-8 w-full max-w-full min-w-0 shrink justify-start gap-2 rounded-md px-1 py-1 text-left text-sm font-semibold whitespace-normal [@media(pointer:coarse)]:min-h-11"
                data-fold-toggle={sectionId}
              >
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground"
                  data-fold-chevron=""
                  data-open={open ? "true" : "false"}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 text-start [overflow-wrap:anywhere]">{title}</span>
                {subtitle ? (
                  <span className="max-w-full shrink text-xs font-normal text-muted-foreground tabular-nums [overflow-wrap:anywhere]" data-fold-count="">
                    {subtitle}
                  </span>
                ) : count !== undefined && count !== null ? (
                  <Badge variant="secondary" className="shrink-0 tabular-nums" data-fold-count="">
                    {count}
                  </Badge>
                ) : null}
              </Button>
            </CollapsibleTrigger>
          </h3>
          <CollapsibleContent
            ref={foldRef}
            forceMount={fold.mounted || undefined}
            className="orch-fold-grid"
            data-fold-state={fold.phase}
          >
            {fold.mounted ? <div className="orch-fold-inner">{content}</div> : null}
          </CollapsibleContent>
        </section>
      </Collapsible>
    );
  }

  const shownCount = badgeCount !== undefined ? badgeCount : count;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        aria-label={label}
        className={cn("pe-sec", className)}
        data-fold-section={sectionId}
        data-fold-open={open ? "true" : "false"}
        data-fold-bar={bar ? "true" : undefined}
        data-quiet={quiet ? "true" : undefined}
        {...data}
      >
        {bar ? (
          <style href={styleHref("orch-fold-bar", foldBarCss)} precedence="default">
            {foldBarCss}
          </style>
        ) : null}
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className={
              bar
                ? cn("pe-fold-btn pe-fold-bar", phone && "pe-fold-bar-phone")
                : cn(
                    "pe-fold-btn h-auto w-full max-w-full min-w-0 shrink flex-wrap items-center justify-between gap-x-2 gap-y-1 text-left whitespace-normal",
                    phone ? "min-h-11 rounded-none px-1 py-2" : "min-h-7 rounded-md px-1.5 py-1 [@media(pointer:coarse)]:min-h-11",
                  )
            }
            data-fold-toggle={sectionId}
          >
            <span className={bar ? "pe-fold-bar-left" : "flex min-w-0 flex-1 items-center gap-1.5"}>
              <ChevronRight
                className="size-3.5 shrink-0 text-muted-foreground"
                data-fold-chevron=""
                data-open={open ? "true" : "false"}
                aria-hidden
              />
              {icon ? (
                <span data-sec-icon={iconStatus} aria-hidden="true">
                  {icon}
                </span>
              ) : null}
              <span className="min-w-0 truncate [overflow-wrap:anywhere]">{title}</span>
              {shownCount !== undefined && shownCount !== null ? (
                <Badge
                  variant="secondary"
                  className={cn("pe-count shrink-0 tabular-nums", quiet && "pe-count-quiet")}
                  data-fold-count={subtitle ? undefined : ""}
                >
                  {shownCount}
                </Badge>
              ) : null}
            </span>
            {subtitle ? (
              <span className="pe-sub max-w-full shrink" data-fold-count="">
                {subtitle}
              </span>
            ) : null}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent
          ref={foldRef}
          forceMount={fold.mounted || undefined}
          className="orch-fold-grid"
          data-fold-state={fold.phase}
        >
          {fold.mounted ? (
            <div className="orch-fold-inner">
              <div
                className={bar ? "pe-bar-body" : "flex min-w-0 flex-col gap-1.5"}
                data-phone={bar && phone ? "true" : undefined}
                data-fold-capped={capped ? "true" : undefined}
              >
                {content}
              </div>
            </div>
          ) : null}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
