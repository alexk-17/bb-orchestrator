import { useState } from "react";
import type { z } from "zod";
import {
  WRITES,
  type Projects,
  type archiveProjectBody,
  type directMessageBody,
  type holdBody,
  type moveFreshBody,
  type priorityBody,
  type projectModeBody,
  type startLeadBody,
} from "../contract.ts";
import { Crosshair, Ellipsis, Pin } from "lucide-react";
import { ASK_STATUS_TEXT, statusStale } from "./command-center.ts";
import { projectScopeAction } from "./kit.ts";
import { PRIORITIES, PRIORITY_TONES, css, type Priority } from "./palette.ts";
import { write } from "./store.ts";
import { Btn } from "./ui.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";

type Project = Projects[number];

const TOUCH_ITEM = "[@media(pointer:coarse)]:min-h-11";

export function PriorityDot({ p }: { p: Priority }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: css(PRIORITY_TONES[p]) }} />;
}

export function askStatusFor(project: Project, now: number, refetchAll: () => void): (() => void) | null {
  if (!project.lead || project.heldAt !== null || (project.status && !statusStale(project, now))) return null;
  if (project.direct?.messages.some((m) => m.text === ASK_STATUS_TEXT && m.state !== "closed")) return null;
  return () => {
    const body: z.input<typeof directMessageBody> = { slug: project.slug, text: ASK_STATUS_TEXT, followUp: null };
    void write(WRITES.directMessage, body, { kind: "other", where: `lead:${project.slug}`, after: refetchAll });
  };
}

export function MoreMenu({
  project,
  busy,
  refetchAll,
  narrow,
  onArchive,
  askStatus,
  askInMenu = false,
  onPin,
  onMove,
}: {
  project: Project;
  busy: boolean;
  refetchAll: () => void;
  narrow: boolean;
  onArchive: () => void;
  askStatus: (() => void) | null;
  askInMenu?: boolean;
  onPin?: () => void;
  onMove?: () => void;
}) {
  const held = project.heldAt !== null;
  const setPriority = (priority: Priority) => {
    if (priority === project.priority) return;
    const body: z.input<typeof priorityBody> = { slug: project.slug, priority };
    void write(WRITES.priority, body, { kind: "other", where: "projects", after: refetchAll });
  };
  const hold = () => {
    const body: z.input<typeof holdBody> = { slug: project.slug, held: !held };
    void write(WRITES.hold, body, { kind: "other", where: "projects", after: refetchAll });
  };
  const startLead = () => {
    const body: z.input<typeof startLeadBody> = { slug: project.slug };
    void write(WRITES.startLead, body, { kind: "other", where: `lead:${project.slug}`, after: refetchAll });
  };
  const mode = projectScopeAction(project.mode);
  const setMode = () => {
    if (mode.kind !== "project") return;
    const body: z.input<typeof projectModeBody> = { slug: project.slug, mode: mode.mode };
    void write(WRITES.projectMode, body, { kind: "other", where: `lead:${project.slug}`, after: refetchAll });
  };
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Btn
          tone="ghost"
          size={narrow ? "md" : "sm"}
          className={narrow ? "size-11 shrink-0" : "[@media(pointer:coarse)]:size-11 shrink-0"}
          icon={<Ellipsis aria-hidden />}
          data-more={project.slug}
          title="More: priority, hold, archive"
          aria-label={`More for ${project.slug}`}
          disabled={busy}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={project.slug} className="min-w-48">
        {onPin ? (
          <DropdownMenuItem className={TOUCH_ITEM} disabled={busy} data-pin-document={project.slug} onSelect={onPin}>
            <Pin aria-hidden />
            Pin a document…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className={TOUCH_ITEM} disabled={busy} data-project-mode={mode.kind === "project" ? mode.mode : ""} onSelect={setMode}>
          <Crosshair aria-hidden />
          {mode.label}
        </DropdownMenuItem>
        {narrow && !project.lead ? (
          <DropdownMenuItem className={TOUCH_ITEM} disabled={busy || held} data-start-lead={project.slug} onSelect={startLead}>
            Start lead
          </DropdownMenuItem>
        ) : null}
        {(narrow || askInMenu) && askStatus ? (
          <DropdownMenuItem className={TOUCH_ITEM} disabled={busy} data-ask-status={project.slug} onSelect={askStatus}>
            Ask for status
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className={TOUCH_ITEM} data-priority={project.slug}>
            Priority: {project.priority}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={project.priority} onValueChange={(v) => setPriority(v as Priority)}>
              {PRIORITIES.map((p) => (
                <DropdownMenuRadioItem key={p} className={TOUCH_ITEM} value={p} disabled={busy} data-priority-pick={p}>
                  <PriorityDot p={p} />
                  {PRIORITY_TONES[p].label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {project.lead && onMove ? (
          <DropdownMenuItem className={TOUCH_ITEM} disabled={busy} data-move-fresh={project.slug} onSelect={onMove}>
            Move lead to a fresh thread…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className={TOUCH_ITEM} disabled={busy} data-hold={project.slug} onSelect={hold}>
          {held ? "Resume" : "Put on hold"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={TOUCH_ITEM} variant="destructive" disabled={busy} data-archive-project={project.slug} onSelect={onArchive}>
          Archive…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ArchiveConfirm({
  project,
  open,
  busy,
  refetchAll,
  onDone,
}: {
  project: Project;
  open: boolean;
  busy: boolean;
  refetchAll: () => void;
  onDone: () => void;
}) {
  const [inFlight, setInFlight] = useState<string[] | null>(null);
  const close = () => {
    setInFlight(null);
    onDone();
  };
  const archive = async () => {
    const body: z.input<typeof archiveProjectBody> = { slug: project.slug, ...(inFlight ? { force: true } : {}) };
    const out = await write(WRITES.archiveProject, body, { kind: "other", where: `lead:${project.slug}`, after: refetchAll });
    const held = out?.ok ? (out.result as { inFlight?: string[] } | null)?.inFlight : undefined;
    if (held?.length) setInFlight(held);
    else close();
  };
  const n = project.summary?.threads.total ?? project.threads;
  return (
    <AlertDialog open={open} onOpenChange={(o) => (o ? undefined : close())}>
      <AlertDialogContent size="sm" aria-label={`Archive ${project.slug}`} data-archive-confirm={project.slug}>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive {project.slug}?</AlertDialogTitle>
          <AlertDialogDescription>
            {project.lead ? `Its lead and ${n} ${n === 1 ? "thread" : "threads"} are retired` : "Its threads are retired"}, and their open cards withdrawn. bb archives only threads with nothing to
            lose. A thread with uncommitted or unpushed work, an open PR, or a state that can't be read keeps its worktree: it is stopped and hidden, and so is the lead while any thread is kept. The board lists
            what was kept. Bring back restarts the lead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {inFlight ? (
          <div className="text-sm" data-archive-in-flight={project.slug}>
            <p className="font-medium">Work is in flight:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              {inFlight.map((line) => (
                <li key={line} className="break-words">{line}</li>
              ))}
            </ul>
            <p className="mt-2 text-muted-foreground">Archive anyway stops what is running, closes the PR waits and drops those goes.</p>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel className={TOUCH_ITEM} data-archive-cancel="">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            className={TOUCH_ITEM}
            variant="destructive"
            data-archive-go={project.slug}
            data-archive-force={inFlight ? "true" : "false"}
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              void archive();
            }}
          >
            {inFlight ? "Archive anyway" : "Archive project"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function MoveConfirm({
  address,
  threadId,
  open,
  busy,
  where,
  refetchAll,
  onDone,
}: {
  address: string;
  threadId: string;
  open: boolean;
  busy: boolean;
  where: string;
  refetchAll: () => void;
  onDone: () => void;
}) {
  const move = () => {
    onDone();
    const body: z.input<typeof moveFreshBody> = { threadId };
    void write(WRITES.moveFresh, body, { kind: "other", where, after: refetchAll });
  };
  return (
    <AlertDialog open={open} onOpenChange={(o) => (o ? undefined : onDone())}>
      <AlertDialogContent size="sm" aria-label={`Move ${address}`} data-move-confirm={address}>
        <AlertDialogHeader>
          <AlertDialogTitle>Move {address} to a fresh thread?</AlertDialogTitle>
          <AlertDialogDescription>
            A new thread in the same folder takes over its mail, cards and threads, and reads its newest handoff file first. The old thread is stopped and hidden, never
            archived. It needs a handoff-&lt;date&gt;.md written in the last 24 hours, and waits while the agent is mid-turn.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={TOUCH_ITEM} data-move-cancel="">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction className={TOUCH_ITEM} data-move-go={address} disabled={busy} onClick={move}>
            Move
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ProjectMoreMenu({
  project,
  busy,
  refetchAll,
  now,
  narrow = true,
  onPin,
}: {
  project: Project;
  busy: boolean;
  refetchAll: () => void;
  now: number;
  narrow?: boolean;
  onPin?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [moving, setMoving] = useState(false);
  const askStatus = askStatusFor(project, now, refetchAll);
  return (
    <>
      <MoreMenu
        project={project}
        busy={busy}
        refetchAll={refetchAll}
        narrow={narrow}
        onArchive={() => setConfirming(true)}
        askStatus={askStatus}
        askInMenu
        onPin={onPin}
        onMove={() => setMoving(true)}
      />
      <ArchiveConfirm project={project} open={confirming} busy={busy} refetchAll={refetchAll} onDone={() => setConfirming(false)} />
      {project.lead ? (
        <MoveConfirm
          address={project.lead.address}
          threadId={project.lead.threadId}
          open={moving}
          busy={busy}
          where={`lead:${project.slug}`}
          refetchAll={refetchAll}
          onDone={() => setMoving(false)}
        />
      ) : null}
    </>
  );
}
