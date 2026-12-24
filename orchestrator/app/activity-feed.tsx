import { Divider, usePanelSize } from "./panel-resize.tsx";
import { ChevronUp, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { LiveCard } from "./chat-widgets.tsx";
import { VisualButton } from "./ui/visual-button.tsx";
import type { Update } from "./visual-updates.ts";

type Props = {
  rows: Update[];
  current: Update;
  title: string;
  compact: boolean;
  select: (key: string) => void;
  hide: (key: string) => void;
};

// Keep native trackpad and touch scrolling inside the updates. Only a deliberate jump
// (buttons, keyboard or picking a row in Activity) should align a card to the top.
export function ActivityFeed({ rows, current, title, compact, select, hide }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const reading = useRef<string | null>(null);
  const index = rows.indexOf(current);
  const last = rows.length - 1;
  const size = usePanelSize("updates-" + title.toLowerCase().replaceAll(" ", "-"));
  const natural = compact ? "min(20vh, 158px)" : "min(26vh, 228px)";
  const limit = size.value == null ? natural : "min(43vh, " + size.value + "px)";
  const jump = (i: number) => {
    if (!rows[i]) return;
    reading.current = null;
    if (index === i) align(i);
    else select(rows[i].key);
  };
  function align(i: number) {
    const box = viewport.current;
    const card = box?.children[i] as HTMLElement | undefined;
    if (box && card) box.scrollTop = card.offsetTop;
  }
  useLayoutEffect(() => {
    if (reading.current !== current.key) align(index);
    reading.current = null;
  }, [index, current.key]);
  function onScroll() {
    const box = viewport.current;
    if (!box || !last) return;
    // Prefer the leading card until at least half of it has scrolled out.
    let i = 0;
    const top = box.scrollTop;
    for (let j = 0; j < last; j++) {
      const el = box.children[j] as HTMLElement;
      if (top < el.offsetTop + el.offsetHeight - Math.min(el.offsetHeight, box.clientHeight) / 2) break;
      i = j + 1;
    }
    if (i !== index && rows[i]) {
      reading.current = rows[i].key;
      select(rows[i].key);
    }
  }
  return (
    <div className="mx-auto mt-1 min-w-0 max-w-[736px]" data-activity-feed="">
      {last > 0 && (
        <div className="mb-1 flex items-center gap-1 text-muted-foreground">
          <span className="mr-auto text-[11px] font-medium">{title}</span>
          <VisualButton
            type="button"
            aria-label="Previous update"
            className="rounded p-1 hover:bg-muted"
            onClick={() => jump(index - 1)}
            disabled={!index}
          >
            <ChevronUp size={14} />
          </VisualButton>
          <span data-activity-position="" className="min-w-[5ch] text-center tabular-nums text-foreground" aria-live="polite">
            {index + 1} / {rows.length}
          </span>
          <VisualButton
            type="button"
            aria-label="Next update"
            className="rounded p-1 hover:bg-muted"
            onClick={() => jump(index + 1)}
            disabled={index === last}
          >
            <ChevronDown size={14} />
          </VisualButton>
        </div>
      )}
      <div
        ref={viewport}
        data-activity-scroll=""
        role="region"
        aria-label={title + " updates"}
        tabIndex={0}
        className="relative min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg focus-visible:outline-1 focus-visible:outline-ring"
        style={{ height: size.value == null ? undefined : limit, maxHeight: limit, scrollbarWidth: "thin" }}
        onScroll={onScroll}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const to = ({ ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last } as Record<string, number>)[e.key];
          if (to === undefined) return;
          e.preventDefault();
          jump(to);
        }}
      >
        {rows.map((r, i) => (
          <div
            key={r.key}
            data-activity-entry={i + 1}
            aria-current={index === i ? "true" : undefined}
            className="min-w-0 pb-1.5"
            style={last > 0 && i === last ? { minHeight: limit } : undefined}
          >
            <LiveCard
              row={r}
              hide={() => {
                if (r.key === current.key && last > 0) select(rows[i === last ? i - 1 : i + 1].key);
                hide(r.key);
              }}
            />
          </div>
        ))}
      </div>
      <Divider
        size={size}
        label="chat updates"
        initial={compact ? 158 : 228}
        min={80}
        max={560}
        measure={() => viewport.current?.clientHeight}
      />
    </div>
  );
}
