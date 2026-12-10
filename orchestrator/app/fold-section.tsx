import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { defaultSectionOpen, useProjectFold } from "./pr-groups.ts";
import type { StatusKey } from "./status-badge.tsx";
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
  variant?: "expand" | "detail";
  className?: string;
  children: ReactNode | (() => ReactNode);
  [data: `data-${string}`]: string | undefined;
}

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
  const content = open ? (typeof children === "function" ? children() : children) : null;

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
                {open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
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
          <CollapsibleContent>{content}</CollapsibleContent>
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
        data-quiet={quiet ? "true" : undefined}
        {...data}
      >
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className={cn(
              "pe-fold-btn h-auto w-full max-w-full min-w-0 shrink flex-wrap items-center justify-between gap-x-2 gap-y-1 text-left whitespace-normal",
              phone ? "min-h-11 rounded-none px-1 py-2" : "min-h-7 rounded-md px-1.5 py-1 [@media(pointer:coarse)]:min-h-11",
            )}
            data-fold-toggle={sectionId}
          >
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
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
        <CollapsibleContent className="flex min-w-0 flex-col gap-1.5">{content}</CollapsibleContent>
      </section>
    </Collapsible>
  );
}
