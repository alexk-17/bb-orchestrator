import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useDetailQuery } from "./detail-query.ts";
import { ArrowUpDown, ChevronDown, ChevronUp, GripVertical, RotateCw, X } from "lucide-react";
import { touches } from "../change-notice.ts";
import { WRITES, rpcContract, type ProjectOrderMode, type ProjectOrderPref, type ProjectOrderPreviews, type Projects } from "../contract.ts";
import type { ProjectOrderItem } from "../core/project-order.ts";
import { useChangeNotice } from "./change-listener.ts";
import { startListDrag } from "./list-reorder-drag.ts";
import { useFlipOrder } from "./motion.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { REORDER_PRESETS, draftSlugsForMode, moveItem, reorderKeyTarget, reorderableProjects } from "./project-reorder-model.ts";
import { write, type Outcome } from "./store.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "./ui/sheet.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { useIsMobile } from "./ui/use-mobile.ts";
import { cn } from "./ui/utils.ts";

export type ProjectReorderButtonProps = {
  onClick: () => void;
  phone?: boolean;
  className?: string;
};

export function ProjectReorderButton({ onClick, phone, className }: ProjectReorderButtonProps) {
  const mobile = useIsMobile();
  const compactTouch = phone || mobile;
  return (
    <Button
      type="button"
      variant={phone ? "ghost" : "outline"}
      size="sm"
      data-reorder-open=""
      className={cn(compactTouch && "min-h-11 px-3", phone && "rounded-none text-muted-foreground", className)}
      onClick={onClick}
    >
      <ArrowUpDown className="size-3.5 shrink-0" aria-hidden />
      <span>Reorder</span>
    </Button>
  );
}

export type ProjectReorderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly Projects[number][];
  itemsByProject?: ReadonlyMap<string, readonly OwnerItem[]>;
  pref?: ProjectOrderPref | null;
  previews?: ProjectOrderPreviews | null;
  phone?: boolean;
  after: () => void;
  onSave?: (payload: { mode: ProjectOrderMode; slugs: string[] }) => Promise<Outcome | null>;
};

export type ProjectReorderPanelProps = {
  open: boolean;
  useSheet: boolean;
  projects: readonly Projects[number][];
  itemsByProject?: ReadonlyMap<string, readonly OwnerItem[]>;
  pref?: ProjectOrderPref | null;
  previews?: ProjectOrderPreviews | null;
  onClose: () => void;
  after: () => void;
  onSave?: (payload: { mode: ProjectOrderMode; slugs: string[] }) => Promise<Outcome | null>;
  onSavingChange?: (saving: boolean) => void;
  onModeChange?: (mode: ProjectOrderMode) => void;
};

export function ProjectReorderPanel({
  open,
  useSheet,
  projects,
  itemsByProject,
  pref,
  previews,
  onClose,
  after,
  onSave,
  onSavingChange,
  onModeChange,
}: ProjectReorderPanelProps) {
  const prefQuery = useDetailQuery({ contract: rpcContract, method: "projectOrderPref", input: null, enabled: open && pref === undefined });
  const previewsQuery = useDetailQuery({ contract: rpcContract, method: "projectOrderPreviews", input: null, enabled: open && previews === undefined });

  const latestQueries = useRef({ pref: prefQuery.refetch, previews: previewsQuery.refetch });
  latestQueries.current = { pref: prefQuery.refetch, previews: previewsQuery.refetch };

  useChangeNotice((n) => {
    if (!open) return;
    if (pref === undefined && touches(n, "projectOrderPref")) void latestQueries.current.pref();
    if (previews === undefined && touches(n, "projectOrderPreviews")) void latestQueries.current.previews();
  });

  const resolvedPref = pref !== undefined ? pref : prefQuery.data;
  const resolvedPreviews = previews !== undefined ? previews : previewsQuery.data;
  const loadError = (pref === undefined ? prefQuery.error : null) ?? (previews === undefined ? previewsQuery.error : null);
  const prefReady = resolvedPref !== undefined && resolvedPref !== null;
  const previewsReady = resolvedPreviews !== undefined && resolvedPreviews !== null;
  const ready = prefReady && previewsReady && !loadError;

  const { items, excludedCount } = useMemo(() => reorderableProjects(projects, itemsByProject), [projects, itemsByProject]);
  const bySlug = useMemo(() => new Map<string, ProjectOrderItem>(items.map((item) => [item.slug, item])), [items]);

  const initialMode: ProjectOrderMode = resolvedPref?.saved ? resolvedPref.mode : "priority";
  const initialSlugs = useMemo(
    () => (ready ? draftSlugsForMode(items, initialMode, resolvedPref?.slugs ?? [], resolvedPreviews) : []),
    [ready, items, initialMode, resolvedPref?.slugs, resolvedPreviews],
  );

  const [draftMode, setDraftMode] = useState<ProjectOrderMode>(initialMode);
  const [draftSlugs, setDraftSlugs] = useState<string[]>(initialSlugs);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const skipFlipRef = useRef(false);
  const draftSlugsRef = useRef<string[]>(draftSlugs);
  draftSlugsRef.current = draftSlugs;
  useFlipOrder(listRef, "data-reorder-row", draftSlugs, { phone: useSheet, disabled: !open || !ready, skipRef: skipFlipRef });
  const wasOpen = useRef(false);
  const dirtyRef = useRef(false);

  useEffect(() => {
    onModeChange?.(draftMode);
  }, [draftMode, onModeChange]);

  useEffect(() => {
    onSavingChange?.(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    if (open && !wasOpen.current) {
      dirtyRef.current = false;
      setError("");
      setStatus("");
      setSaving(false);
      if (pref === undefined) void latestQueries.current.pref();
      if (previews === undefined) void latestQueries.current.previews();
    }
    wasOpen.current = open;
  }, [open, pref, previews]);

  useEffect(() => {
    if (!open || !ready || dirtyRef.current) return;
    setDraftMode(initialMode);
    draftSlugsRef.current = initialSlugs;
    setDraftSlugs(initialSlugs);
  }, [open, ready, initialMode, initialSlugs]);

  const retryLoad = useCallback(() => {
    setError("");
    if (pref === undefined) void latestQueries.current.pref();
    if (previews === undefined) void latestQueries.current.previews();
  }, [pref, previews]);

  const selectPreset = useCallback(
    (mode: ProjectOrderMode) => {
      if (!ready || saving) return;
      dirtyRef.current = true;
      setError("");
      setDraftMode(mode);
      const next = draftSlugsForMode(items, mode, draftSlugsRef.current, resolvedPreviews);
      draftSlugsRef.current = next;
      setDraftSlugs(next);
      const label = REORDER_PRESETS.find((p) => p.id === mode)?.label ?? mode;
      setStatus(`Sorted by ${label}`);
    },
    [ready, saving, items, resolvedPreviews],
  );

  const focusRow = useCallback((slug: string, selector?: string) => {
    requestAnimationFrame(() => {
      const root = listRef.current;
      if (!root) return;
      const row = root.querySelector<HTMLElement>(`[data-reorder-row="${CSS.escape(slug)}"]`);
      if (!row) return;
      const target = selector ? row.querySelector<HTMLElement>(selector) : row;
      const focusable = target && !(target as HTMLButtonElement).disabled ? target : row;
      focusable.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    });
  }, []);

  const moveRow = useCallback(
    (from: number, to: number, focus?: { slug: string; selector?: string }) => {
      if (!ready || saving || from === to) return;
      dirtyRef.current = true;
      setError("");
      setDraftMode("custom");
      const next = moveItem(draftSlugsRef.current, from, to);
      draftSlugsRef.current = next;
      setDraftSlugs(next);
      const moved = next[to];
      if (moved) setStatus(`Moved ${moved} to position ${to + 1} of ${next.length}`);
      if (focus) focusRow(focus.slug, focus.selector);
    },
    [ready, saving, focusRow],
  );

  const onHandlePointerDown = useCallback(
    (index: number, slug: string, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!ready || saving) return;
      const row = e.currentTarget.closest<HTMLElement>("[data-reorder-row]");
      startListDrag(e, {
        list: listRef.current,
        row,
        label: slug,
        fromIndex: index,
        onDrop: (from, to) => {
          if (from !== to) skipFlipRef.current = true;
          moveRow(from, to);
        },
      });
    },
    [ready, saving, moveRow],
  );

  const onRowKeyDown = useCallback(
    (index: number, slug: string, e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!ready || saving) return;
      const targetEl = e.target as HTMLElement;
      const onActionBtn = !!targetEl.closest("[data-reorder-up],[data-reorder-down]");
      if (onActionBtn && !e.altKey) return;
      const next = reorderKeyTarget(e.key, index, draftSlugsRef.current.length);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      const selector = targetEl.closest("[data-reorder-handle]") ? "[data-reorder-handle]" : undefined;
      moveRow(index, next, { slug, selector });
    },
    [ready, saving, moveRow],
  );

  const cancel = useCallback(() => {
    if (saving) return;
    onClose();
  }, [saving, onClose]);

  const save = useCallback(async () => {
    if (!ready || saving) return;
    setSaving(true);
    setError("");
    const payload = { mode: draftMode, slugs: draftMode === "custom" ? draftSlugsRef.current : [] };
    const result = onSave
      ? await onSave(payload)
      : await write(WRITES.projectOrder, payload, { kind: "other", where: "projects-reorder", after });
    setSaving(false);
    if (!result) {
      setError("Another action is in progress. Try again.");
      return;
    }
    if (!result.ok) {
      setError(result.message || "Could not save project order.");
      return;
    }
    onClose();
  }, [ready, saving, draftMode, onSave, after, onClose]);

  const presetsBar = (
    <div
      className={cn("flex flex-wrap items-center gap-1.5", useSheet ? "px-4 pb-3" : "px-6 pb-3")}
      role="group"
      aria-label="Sort presets"
      data-reorder-presets=""
    >
      {REORDER_PRESETS.map((preset) => {
        const active = ready && draftMode === preset.id;
        return (
          <Button
            key={preset.id}
            type="button"
            variant={active ? "secondary" : "outline"}
            size="sm"
            aria-pressed={active}
            disabled={!ready || saving}
            data-reorder-preset={preset.id}
            className={cn(
              useSheet && "min-h-11 px-3",
              active && "border-foreground/30 font-semibold",
            )}
            onClick={() => selectPreset(preset.id)}
          >
            {preset.label}
          </Button>
        );
      })}
    </div>
  );

  const listBody = (
    <div
      ref={listRef}
      role="list"
      aria-label="Projects order"
      data-reorder-list=""
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overflow-x-hidden divide-y border-y",
        useSheet ? "px-2" : "max-h-[min(52dvh,440px)] px-4",
      )}
    >
      {loadError ? (
        <div role="alert" data-reorder-load-error="" className="flex flex-col items-center gap-3 px-4 py-6 text-center">
          <p className="m-0 text-sm text-destructive">Could not load saved project order.</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-reorder-retry=""
            className={cn(useSheet && "min-h-11 px-4")}
            onClick={retryLoad}
          >
            <RotateCw className="size-3.5" aria-hidden />
            Retry
          </Button>
        </div>
      ) : !ready ? (
        <div role="status" aria-label="Loading project order" data-reorder-loading="" className="flex flex-col gap-2 py-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : draftSlugs.length === 0 ? (
        <p className="m-0 px-2 py-6 text-center text-sm text-muted-foreground">No active projects to reorder.</p>
      ) : (
        <>
          {draftSlugs.map((slug, index) => {
            const meta = bySlug.get(slug);
            const needsCount = meta?.needsCount ?? 0;
            const isFirst = index === 0;
            const isLast = index === draftSlugs.length - 1;
            return (
              <div
                key={slug}
                role="listitem"
                tabIndex={0}
                data-reorder-row={slug}
                data-reorder-index={index}
                aria-label={`${slug}, position ${index + 1} of ${draftSlugs.length}. Use Arrow Up or Arrow Down to move.`}
                onKeyDown={(e) => onRowKeyDown(index, slug, e)}
                className={cn(
                  "flex min-w-0 items-center gap-1.5 rounded-md outline-none focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  useSheet ? "min-h-12 py-1" : "min-h-11 py-1.5",
                )}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-reorder-handle={slug}
                  aria-label={`Drag ${slug}`}
                  disabled={saving}
                  style={{ touchAction: "none" }}
                  className={cn(
                    "shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing",
                    useSheet && "size-11",
                  )}
                  onPointerDown={(e) => onHandlePointerDown(index, slug, e)}
                >
                  <GripVertical className="size-4" aria-hidden />
                </Button>
                {!useSheet ? (
                  <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={slug}>
                  {slug}
                </span>
                {!useSheet && needsCount > 0 ? (
                  <Badge variant="secondary" className="shrink-0 tabular-nums">
                    {needsCount}
                  </Badge>
                ) : null}
                {!useSheet && (meta?.priority === "urgent" || meta?.priority === "high") ? (
                  <Badge variant="outline" className="shrink-0">
                    {meta.priority}
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-reorder-up={slug}
                  aria-label={`Move ${slug} up`}
                  disabled={isFirst || saving}
                  className={cn("shrink-0", useSheet && "size-11")}
                  onClick={() => moveRow(index, index - 1, { slug, selector: "[data-reorder-up]" })}
                >
                  <ChevronUp className="size-4" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-reorder-down={slug}
                  aria-label={`Move ${slug} down`}
                  disabled={isLast || saving}
                  className={cn("shrink-0", useSheet && "size-11")}
                  onClick={() => moveRow(index, index + 1, { slug, selector: "[data-reorder-down]" })}
                >
                  <ChevronDown className="size-4" aria-hidden />
                </Button>
              </div>
            );
          })}
          {excludedCount > 0 ? (
            <p className="m-0 px-2 py-2.5 text-xs text-muted-foreground" data-reorder-excluded={excludedCount}>
              {excludedCount}{" "}
              {excludedCount === 1
                ? "scoping or off-the-clock project stays in its own section."
                : "scoping or off-the-clock projects stay in their own sections."}
            </p>
          ) : null}
        </>
      )}
    </div>
  );

  const liveRegion = (
    <div className="sr-only" role="status" aria-live="polite" data-reorder-status="">
      {status}
    </div>
  );

  const footerContent = (
    <>
      {error ? (
        <p role="alert" className="m-0 mr-auto text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        data-reorder-cancel=""
        className={cn(useSheet && "min-h-11 flex-1")}
        disabled={saving}
        onClick={cancel}
      >
        Cancel
      </Button>
      <Button
        type="button"
        data-reorder-save=""
        className={cn(useSheet && "min-h-11 flex-1")}
        disabled={!ready || saving}
        onClick={() => void save()}
      >
        {saving ? "Saving…" : "Save"}
      </Button>
    </>
  );

  return (
    <>
      {presetsBar}
      {listBody}
      {liveRegion}
      {useSheet ? (
        <SheetFooter className="mt-0 flex flex-row items-center justify-end gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {footerContent}
        </SheetFooter>
      ) : (
        <DialogFooter className="flex-row items-center justify-end gap-2 px-6 py-3">
          {footerContent}
        </DialogFooter>
      )}
    </>
  );
}

export function ProjectReorderDialog({
  open,
  onOpenChange,
  projects,
  itemsByProject,
  pref,
  previews,
  phone,
  after,
  onSave,
}: ProjectReorderDialogProps) {
  const mobile = useIsMobile();
  const useSheet = Boolean(phone || mobile);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<ProjectOrderMode>("priority");
  const handleClose = useCallback(() => {
    if (!saving) onOpenChange(false);
  }, [saving, onOpenChange]);

  if (useSheet) {
    return (
      <Sheet open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          data-reorder-dialog="sheet"
          data-reorder-mode={mode}
          className="flex max-h-[82dvh] w-full flex-col gap-0 overflow-hidden rounded-t-xl p-0"
        >
          <SheetHeader className="flex flex-row items-start justify-between gap-2 px-4 pt-3 pb-2 text-left">
            <div className="min-w-0 flex-1">
              <SheetTitle className="text-base">Reorder projects</SheetTitle>
              <SheetDescription className="text-xs">Drag, use arrows, or pick a preset.</SheetDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close"
              data-reorder-close=""
              className="size-11 shrink-0"
              disabled={saving}
              onClick={handleClose}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </SheetHeader>
          <ProjectReorderPanel
            open={open}
            useSheet
            projects={projects}
            itemsByProject={itemsByProject}
            pref={pref}
            previews={previews}
            onClose={handleClose}
            after={after}
            onSave={onSave}
            onSavingChange={setSaving}
            onModeChange={setMode}
          />
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent
        data-reorder-dialog="dialog"
        data-reorder-mode={mode}
        className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogHeader className="px-6 pt-5 pb-3 text-left">
          <DialogTitle>Reorder projects</DialogTitle>
          <DialogDescription>Drag, use arrows, or pick a preset.</DialogDescription>
        </DialogHeader>
        <ProjectReorderPanel
          open={open}
          useSheet={false}
          projects={projects}
          itemsByProject={itemsByProject}
          pref={pref}
          previews={previews}
          onClose={handleClose}
          after={after}
          onSave={onSave}
          onSavingChange={setSaving}
          onModeChange={setMode}
        />
      </DialogContent>
    </Dialog>
  );
}
