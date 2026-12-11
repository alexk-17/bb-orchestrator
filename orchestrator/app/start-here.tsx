import { FocusSwitch } from "./focus-entry.tsx";
import { Check, MessageCircle, Play } from "lucide-react";
import { WRITES, type Board, type Projects } from "../contract.ts";
import { HOW_IT_WORKS, type GuideSection } from "./guide.ts";
import { gate, write } from "./store.ts";
import { Button } from "./ui/button.tsx";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty.tsx";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, WITH_DESCRIPTION } from "./ui/item.tsx";
import { cn } from "./ui/utils.ts";
import { startSteps } from "./start-steps.ts";
import { PageError } from "./ui.tsx";

function Marker({ n, done }: { n: number; done: boolean }) {
  return (
    <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums", done ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground")} data-step-done={done || undefined}>
      {done ? <Check className="size-3.5" /> : n}
    </span>
  );
}

export function StartHere({ agents, projects, phone, onChat, onProjects, onGuide, refetchAll }: {
  agents: Board["agents"] | undefined;
  projects: Projects | undefined;
  phone: boolean;
  onChat: () => void;
  onProjects: () => void;
  onGuide: (section?: GuideSection) => void;
  refetchAll: () => void;
}) {
  const start = (role: "cos" | "steward") => {
    void write(WRITES.roleStart, { role }, { kind: "other", where: `role:${role}`, after: refetchAll });
  };
  const size = phone ? "default" : "sm";
  const actions = {
    "start-cos": <Button size={size} data-start-cos="" disabled={!agents || gate.lock !== null} onClick={() => start("cos")}><Play />Start CoS</Button>,
    "start-steward": <Button size={size} variant="outline" data-start-steward="" disabled={!agents || gate.lock !== null} onClick={() => start("steward")}><Play />Start Steward</Button>,
    chat: <Button size={size} data-start-chat="" onClick={onChat}><MessageCircle />Open Chat</Button>,
    prompts: <Button size={size} variant="outline" onClick={() => onGuide("starter-prompts")}>Starter prompts</Button>,
    projects: <Button size={size} variant="outline" onClick={onProjects}>Open Projects</Button>,
    verify: <Button size={size} variant="outline" onClick={() => onGuide("verify-setup")}>Verification steps</Button>,
  };
  return (
    <Empty className="mx-auto max-w-xl border-0 px-4 py-6 md:px-8 md:py-10" data-start-here="">
      <EmptyHeader className="max-w-none items-start self-stretch text-left">
        <div className="flex flex-wrap items-center gap-2"><EmptyTitle>Start here</EmptyTitle><FocusSwitch /></div>
        <EmptyDescription>Set up your agents and start your first project.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-none items-stretch gap-3 text-left">
        {startSteps(agents, projects).map(({ id, title, text, done, actions: buttons }, index) => (
          <Item key={id} variant="outline" size="sm" className="items-start" data-start-step={index + 1}>
            <ItemMedia className={WITH_DESCRIPTION}><Marker n={index + 1} done={done} /></ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className={done ? "text-muted-foreground" : undefined}>
                <span className="sr-only">{done ? "Done. " : `Step ${index + 1}. `}</span>
                {title}
              </ItemTitle>
              <ItemDescription className="line-clamp-none">{text}</ItemDescription>
              {!done && buttons.some(Boolean) ? (
                <ItemActions className="mt-2 flex-wrap gap-2">
                  {buttons.map((action) => action && <span key={action}>{actions[action]}</span>)}
                </ItemActions>
              ) : null}
              {id === "agents" ? <><PageError where="role:cos" /><PageError where="role:steward" /></> : null}
            </ItemContent>
          </Item>
        ))}
        <Button variant="link" className="h-auto self-start p-0" data-start-how="" onClick={() => onGuide()}>
          {HOW_IT_WORKS.label}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
