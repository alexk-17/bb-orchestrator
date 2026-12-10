import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { defaultSectionOpen, useProjectFold } from "./pr-groups.ts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { cn } from "./ui/utils.ts";
import { Btn } from "./ui.tsx";

export interface FoldRowProps {
  label: ReactNode;
  count?: ReactNode;
  children: ReactNode | (() => ReactNode);
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  projectSlug?: string;
  sectionId?: string;
  itemCount?: number;
  [d: `data-${string}`]: string | undefined;
}

function FoldRowBody({
  label,
  count,
  children,
  open,
  onOpenChange,
  sectionId,
  data,
}: {
  label: ReactNode;
  count?: ReactNode;
  children: ReactNode | (() => ReactNode);
  open: boolean;
  onOpenChange: (next: boolean) => void;
  sectionId?: string;
  data: Record<string, string | undefined>;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} data-fold-row="" data-fold-section={sectionId} data-fold-open={open ? "true" : "false"} {...data}>
      <h3 className="m-0 min-w-0 font-normal">
        <CollapsibleTrigger asChild>
          <Btn
            tone="ghost"
            className="h-auto min-h-11 w-full max-w-full min-w-0 shrink justify-start gap-2 rounded-none px-4 py-3 text-start font-medium whitespace-normal"
            data-fold-toggle={sectionId ?? ""}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 [overflow-wrap:anywhere]">{label}</span>
            {count !== undefined && count !== null ? (
              <span className="shrink-0 font-normal text-muted-foreground tabular-nums" data-fold-count="">
                {count}
              </span>
            ) : null}
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
          </Btn>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent>{open ? (typeof children === "function" ? children() : children) : null}</CollapsibleContent>
    </Collapsible>
  );
}

function PersistedFoldRow({
  projectSlug,
  sectionId,
  defaultOpen,
  itemCount,
  label,
  count,
  children,
  data,
}: {
  projectSlug: string;
  sectionId: string;
  defaultOpen: boolean;
  itemCount?: number;
  label: ReactNode;
  count?: ReactNode;
  children: ReactNode | (() => ReactNode);
  data: Record<string, string | undefined>;
}) {
  const [open, setOpen] = useProjectFold(projectSlug, sectionId, defaultOpen, itemCount);
  return <FoldRowBody label={label} count={count} open={open} onOpenChange={setOpen} sectionId={sectionId} data={data}>{children}</FoldRowBody>;
}

export function FoldRow({ label, count, children, defaultOpen, open: controlledOpen, onOpenChange, projectSlug, sectionId, itemCount, ...data }: FoldRowProps) {
  const initial = defaultOpen ?? (itemCount !== undefined ? defaultSectionOpen(itemCount) : false);
  const [localOpen, setLocalOpen] = useState(initial);
  if (controlledOpen !== undefined && onOpenChange) {
    return <FoldRowBody label={label} count={count} open={controlledOpen} onOpenChange={onOpenChange} sectionId={sectionId} data={data}>{children}</FoldRowBody>;
  }
  if (projectSlug && sectionId) {
    return (
      <PersistedFoldRow projectSlug={projectSlug} sectionId={sectionId} defaultOpen={initial} itemCount={itemCount} label={label} count={count} data={data}>
        {children}
      </PersistedFoldRow>
    );
  }
  return <FoldRowBody label={label} count={count} open={localOpen} onOpenChange={setLocalOpen} sectionId={sectionId} data={data}>{children}</FoldRowBody>;
}
