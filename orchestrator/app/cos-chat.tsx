import { ThreadChat } from "@get-bb/plugin-sdk/app";
import type { Board } from "../contract.ts";
import { VoiceMic } from "../voice/app/voice-mic.tsx";
import { CosReplies } from "./cos-replies.tsx";
import { EmptyState } from "./ui.tsx";
import { ChatLogSkeleton } from "./skeletons.tsx";
import { usePaneShown } from "./panes.tsx";

export function CosChat({ cos, width, agents, refetchAll }: { cos: { threadId: string } | null | undefined; width: number; agents?: Board["agents"]; refetchAll?: () => void }) {
  const shown = usePaneShown();
  if (cos === undefined) return <ChatLogSkeleton />;
  const after = refetchAll ?? (() => {});
  if (!cos) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <CosReplies agents={agents} refetchAll={after} trailing={<VoiceMic />} />
        <EmptyState title="No Chief of Staff is running" text="Start it from the Projects tab; its chat shows here." />
      </div>
    );
  }
  if (!shown) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-cos-chat="">
      <CosReplies agents={agents} refetchAll={after} trailing={<VoiceMic />} />
      <ThreadChat threadId={cos.threadId} variant={width >= 720 ? "full" : "compact"} className="min-h-0 flex-1" />
    </div>
  );
}
