import { GripVertical } from "lucide-react";
import { startListDrag } from "./list-reorder-drag.ts";
import { reorderKeyTarget } from "./project-reorder-model.ts";

export function OrderHandle({ label, index, count, disabled, onMove }: {
  label: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (from: number, to: number) => void;
}) {
  if (count < 2) return null;
  const hint = `Reorder ${label}. Drag or use the arrow keys.`;
  return (
    <button type="button" disabled={disabled} data-order-handle="" aria-label={hint} title={hint}
      className="inline-flex size-7 shrink-0 touch-none cursor-grab items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline"
      onPointerDown={event => {
        const row = event.currentTarget.closest<HTMLElement>("[data-reorder-row]");
        startListDrag(event, { row, list: row?.parentElement ?? null, label, fromIndex: index, onDrop: onMove });
      }}
      onKeyDown={event => {
        const to = reorderKeyTarget(event.key, index, count);
        if (to === null) return;
        event.preventDefault();
        event.stopPropagation();
        onMove(index, to);
      }}>
      <GripVertical className="size-4" aria-hidden />
    </button>
  );
}
