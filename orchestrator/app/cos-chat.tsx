import { ThreadChat } from "@get-bb/plugin-sdk/app";
import { EmptyState, Muted } from "./ui.tsx";
import { usePaneShown } from "./panes.tsx";

export function CosChat({ cos, width }: { cos: { threadId: string } | null | undefined; width: number }) {
  const shown = usePaneShown();
  if (cos === undefined) return <Muted>Loading…</Muted>;
  if (!cos) return <EmptyState title="No Chief of Staff is running" text="Start it from the Projects tab; its chat shows here." />;
  if (!shown) return null;
  return <ThreadChat threadId={cos.threadId} variant={width >= 720 ? "full" : "compact"} className="min-h-0 flex-1" />;
}
