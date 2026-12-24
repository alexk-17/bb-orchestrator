import { constrain } from "./panel-size.ts";
import { Divider, usePanelSize, SizedSection } from "./panel-resize.tsx";
import {UsageShortcut} from "./provider-credit.tsx";
import { LeadDirectory, type DirectoryProps } from "./lead-directory.tsx";
import type { MouseEvent, PointerEvent, ReactNode } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  ChevronRight,
  Cloud,
  Columns2,
  Ellipsis,
  FolderKanban,
  Gamepad2,
  GitPullRequest,
  GripVertical,
  MessageCircle,
  PackageCheck,
  PanelLeft,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { placeOf, type Nav, type NavLink } from "./nav.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Separator } from "./ui/separator.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
} from "./ui/sidebar.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";
import { cn } from "./ui/utils.ts";

export const ICONS: Record<string, ReactNode> = {
  projects: <FolderKanban />,
  deliverables: <PackageCheck />,
  chat: <MessageCircle />,
  alerts: <Bell />,
  "open-prs": <GitPullRequest />,
  multiplayer: <Users />,
  coderabbit: <GitPullRequest />,
  board: <Activity />,
  cloud: <Cloud />,
  gameboy: <Gamepad2 />,
  settings: <SlidersHorizontal />,
  "how-it-works": <BookOpen />,
  more: <Ellipsis />,
};

type Count = number | string | undefined;
const TOUCH_SHOWN = "[@media(pointer:coarse)]:opacity-100!";
const SOURCE = "select-none [-webkit-touch-callout:none]";
const RAIL_TOUCH_PAD = "[@media(pointer:coarse)]:px-0.5";
const RAIL_TOUCH_BUTTON = "[@media(pointer:coarse)]:group-data-[collapsible=icon]:size-11! [@media(pointer:coarse)]:group-data-[collapsible=icon]:p-3.5!";
const BESIDE_TIP = "Open beside, or drag into a pane";

function RowGrip({ id, group }: { id: string; group: "item" | "sub" }) {
  return (
    <GripVertical
      aria-hidden
      data-nav-grip={id}
      className={cn(
        "pointer-events-none absolute top-1/2 left-0 size-3 -translate-x-1/2 -translate-y-1/2 text-muted-foreground opacity-0 group-data-[collapsible=icon]:hidden [@media(pointer:coarse)]:hidden",
        group === "item" ? "group-hover/menu-item:opacity-100" : "group-hover/menu-sub-item:opacity-100",
      )}
    />
  );
}

const besideClick = (e: MouseEvent) => e.metaKey || e.ctrlKey;

function SubLink({ active, count, onClick, onBeside, onDrag, besideLabel, children, ...data }: { active: boolean; count?: Count; onClick: () => void; onBeside?: () => void; onDrag?: (e: PointerEvent) => void; besideLabel?: string; children: ReactNode; [d: `data-${string}`]: string | undefined }) {
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton asChild isActive={active} className="data-[active=true]:font-medium">
        <Button type="button" variant="ghost" className={cn("w-full justify-start font-normal", SOURCE, onBeside && "pr-8")} aria-current={active ? "page" : undefined} onClick={(e) => (onBeside && besideClick(e) ? onBeside() : onClick())} onPointerDown={onDrag} {...data}>
          <span className="min-w-0 flex-1 truncate text-left">{children}</span>
          {count ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span> : null}
        </Button>
      </SidebarMenuSubButton>
      {onDrag ? <RowGrip id={data["data-nav"] ?? ""} group="sub" /> : null}
      {onBeside ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={besideLabel} data-beside={data["data-nav"]} onClick={onBeside} className={cn("absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 group-hover/menu-sub-item:opacity-100 focus-visible:opacity-100", TOUCH_SHOWN)}>
              <Columns2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{BESIDE_TIP}</TooltipContent>
        </Tooltip>
      ) : null}
    </SidebarMenuSubItem>
  );
}

export function PageSidebar({ directory, nav, view, counts, rail, onToggle, onGo, onBeside, onDrag }: {
  directory?: DirectoryProps;
  nav: Nav;
  view: string;
  counts: Record<string, Count>;
  onGo: (id: string) => void;
  onBeside: (id: string) => void;
  onDrag: (e: PointerEvent, id: string) => void;
  rail: boolean;
  onToggle: () => void;
}) {
  const size=usePanelSize("sidebar");
  const subsOf = (m: NavLink & { subs?: NavLink[] }) => [...(m.subs ?? []), ...(nav.sections[m.id] ?? [])];

  const renderItem = (item: NavLink & { subs?: NavLink[] }) => {
    const subs = subsOf(item);
    const count = counts[item.id];
    return (
      <SidebarMenuItem key={item.id}>
        <SidebarMenuButton
          type="button"
          tooltip={rail ? item.label : undefined}
          isActive={view === item.id}
          className={cn(SOURCE, "pr-8", rail && RAIL_TOUCH_BUTTON)}
          data-nav={item.id}
          onPointerDown={(e) => onDrag(e, item.id)}
          onClick={(e) => (besideClick(e) ? onBeside(item.id) : onGo(item.id))}
        >
          {ICONS[item.id]}
          <span>{item.label}</span>
        </SidebarMenuButton>
        {count ? <SidebarMenuBadge className="font-normal text-muted-foreground group-hover/menu-item:opacity-0 [@media(pointer:coarse)]:right-8">{count}</SidebarMenuBadge> : null}
        <RowGrip id={item.id} group="item" />
        <Tooltip>
          <TooltipTrigger asChild>
            <SidebarMenuAction showOnHover aria-label={`Open ${item.label} beside`} data-beside={item.id} onClick={() => onBeside(item.id)} className={TOUCH_SHOWN}>
              <Columns2 />
            </SidebarMenuAction>
          </TooltipTrigger>
          <TooltipContent side="right">{BESIDE_TIP}</TooltipContent>
        </Tooltip>
        {subs.length ? (
          <SidebarMenuSub>
            {subs.map((s) => (
              <SubLink key={s.id} active={view === s.id} count={counts[s.id]} onClick={() => onGo(s.id)} onBeside={() => onBeside(s.id)} onDrag={(e) => onDrag(e, s.id)} besideLabel={`Open ${s.label} beside`} data-nav={s.id}>
                {s.label}
              </SubLink>
            ))}
          </SidebarMenuSub>
        ) : null}
      </SidebarMenuItem>
    );
  };

  return (
    <SidebarProvider open={!rail} className="min-h-0 w-auto shrink-0">
      <div className="group flex min-h-0" data-collapsible={rail ? "icon" : ""} data-state={rail ? "collapsed" : "expanded"}>
        <Sidebar collapsible="none" aria-label="Orchestrator"
          style={{ width: rail ? "3rem" : "min(40vw, " + constrain(size.value ?? 256, 200, 480) + "px)" }}
          className={cn("border-r", rail && "w-(--sidebar-width-icon)")} data-page-sidebar="" data-rail={rail || undefined}>
          <SidebarHeader className={cn("pb-0", rail && RAIL_TOUCH_PAD)}>
            <SidebarMenu>
              <SidebarMenuItem className="flex items-center gap-2">
                <SidebarMenuButton type="button" tooltip={rail ? "Expand sidebar" : undefined} aria-label={rail ? "Expand sidebar" : "Collapse sidebar"} data-sidebar-toggle="" onClick={onToggle} className={cn("text-muted-foreground", rail && RAIL_TOUCH_BUTTON)}>
                  <PanelLeft />{!rail && <span className="text-xs font-semibold text-foreground">Orchestrator</span>}
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
          <SizedSection id="navigation" label="navigation" min={68} max={560} limit="45vh">
            <SidebarGroup data-nav-group="main" className={rail ? RAIL_TOUCH_PAD : undefined}>
              <SidebarMenu>{nav.main.map(item => renderItem(item.id === "chat" ? { ...item, label: "Chief of Staff" } : item))}</SidebarMenu>
            </SidebarGroup>
            {rail ? <Separator className="mx-2 w-auto" /> : null}
            <SidebarGroup data-nav-group="watch" className={rail ? cn(RAIL_TOUCH_PAD, "py-1") : undefined}>
              {!rail ? <SidebarGroupLabel>Watch</SidebarGroupLabel> : null}
              <SidebarMenu>{nav.watch.map(renderItem)}</SidebarMenu>
            </SidebarGroup>
            {nav.addons.length ? (
              <>
                {rail ? <Separator className="mx-2 w-auto" /> : null}
                <SidebarGroup data-nav-group="addons" className={rail ? cn(RAIL_TOUCH_PAD, "py-1") : undefined}>
                  {!rail ? <SidebarGroupLabel>Add-ons</SidebarGroupLabel> : null}
                  <SidebarMenu>{nav.addons.map(renderItem)}</SidebarMenu>
                </SidebarGroup>
              </>
            ) : null}
            </SizedSection>
            {!rail && directory && <LeadDirectory {...directory} />}
          </SidebarContent>
          <SidebarFooter data-nav-group="bottom" className={cn("pt-0", rail && RAIL_TOUCH_PAD)}>
            <Separator className="mb-1" />
            <UsageShortcut rail={rail}/>
            <SidebarMenu>{nav.bottom.map(renderItem)}</SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        {!rail && <Divider size={size} label="navigation and leads" initial={256} min={200} max={480} x/>}
      </div>
    </SidebarProvider>
  );
}

export function moreGroups(nav: Nav): { id: string; label: string; items: NavLink[] }[] {
  const watchItems: NavLink[] = [];
  for (const w of nav.watch) {
    watchItems.push({ id: w.id, label: w.label });
    for (const s of [...w.subs, ...(nav.sections[w.id] ?? [])]) watchItems.push(s);
  }
  const groups: { id: string; label: string; items: NavLink[] }[] = [
    { id: "watch", label: "Watch", items: watchItems },
    { id: "setup", label: "Set up", items: nav.bottom },
  ];
  if (nav.addons.length) groups.push({ id: "addons", label: "Add-ons", items: nav.addons });
  return groups;
}

function MoreRows({ items, counts, onGo, topBorder = true }: { items: NavLink[]; counts?: Record<string, Count>; onGo: (id: string) => void; topBorder?: boolean }) {
  return (
    <div className={cn("divide-y border-b", topBorder && "border-t")}>
      {items.map((item) => (
        <Button key={item.id} type="button" variant="ghost" data-more-item={item.id} onClick={() => onGo(item.id)} className="h-auto min-h-11 w-full justify-start gap-3 rounded-none px-4 py-3 text-left text-base font-medium">
          <span className="shrink-0 text-muted-foreground [&_svg]:size-4" aria-hidden>
            {ICONS[item.id] ?? <SlidersHorizontal />}
          </span>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {counts?.[item.id] ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{counts[item.id]}</span> : null}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Button>
      ))}
    </div>
  );
}

export function MorePage({ nav, counts, onGo }: { nav: Nav; counts?: Record<string, Count>; onGo: (id: string) => void }) {
  const groups = moreGroups(nav);
  return (
    <nav aria-label="More" data-more-page="" className="mx-[calc(var(--orch-pane-pad,1rem)*-1)] -mt-4 pb-6">
      {groups.map((g, i) => (
        <section key={g.id} aria-label={g.label} data-more-group={g.id} className="min-w-0">
          <h3 className={cn("m-0 px-4 pb-1.5 text-xs font-semibold text-muted-foreground", i === 0 ? "pt-3" : "pt-4")}>
            {g.label}
          </h3>
          <MoreRows items={g.items} counts={counts} onGo={onGo} />
        </section>
      ))}
    </nav>
  );
}

export function BottomBar({ view, counts, onGo }: { nav?: Nav; view: string; counts: { delivered: number; projects: Count }; onGo: (id: string) => void }) {
  const place = placeOf(view);
  const tabs: { id: string; label: string; icon: ReactNode; count: Count; active: boolean; go: () => void }[] = [
    { id: "projects", label: "Projects", icon: ICONS.projects, count: counts.projects, active: place === "projects", go: () => onGo("projects") },
    { id: "deliverables", label: "Delivered", icon: ICONS.deliverables, count: counts.delivered, active: place === "deliverables", go: () => onGo("deliverables") },
    { id: "chat", label: "Chat", icon: ICONS.chat, count: 0, active: place === "chat", go: () => onGo("chat") },
  ];
  const moreOn = !tabs.some((t) => t.active);
  const cell = (active: boolean) => `relative h-12 w-full min-w-0 flex-col justify-start gap-0.5 rounded-none px-0 pt-2 pb-0 text-xs leading-4 font-normal [&_svg:not([class*='size-'])]:size-5 ${active ? "text-foreground" : "text-muted-foreground"}`;
  return (
    <nav aria-label="Orchestrator" data-bottom-bar="" className="grid shrink-0 grid-cols-4 border-t bg-background">
      {tabs.map((t) => (
        <Button key={t.id} type="button" variant="ghost" data-nav={t.id} aria-current={t.active ? "page" : undefined} onClick={t.go} className={cell(t.active)}>
          <span className="relative">
            {t.icon}
            {t.count ? (
              <Badge variant={t.id === "projects" ? "destructive" : "default"} className="absolute -top-2 -right-3 tabular-nums" data-bottom-count={t.id}>
                {t.count}
              </Badge>
            ) : null}
          </span>
          {t.label}
        </Button>
      ))}
      <Button type="button" variant="ghost" data-nav="more" aria-current={moreOn ? "page" : undefined} onClick={() => onGo("more")} className={cn(cell(moreOn), "focus:not-focus-visible:ring-0 focus:not-focus-visible:outline-none pointer-coarse:hover:bg-transparent")}>
        <Ellipsis />
        More
      </Button>
    </nav>
  );
}

export function PlaceLinks({ nav, view, onGo }: { nav: Nav; view: string; onGo: (id: string) => void }) {
  const place = [...nav.main, ...nav.watch].find((m) => m.id === placeOf(view));
  if (!place || !place.subs.length) return null;
  return (
    <nav aria-label={`${place.label} pages`} data-place-links={place.id} className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1 [scrollbar-width:none]">
      {[{ id: place.id, label: place.label }, ...place.subs].map((l) => (
        <Button key={l.id} type="button" variant="ghost" size="sm" data-nav={l.id} aria-current={view === l.id ? "page" : undefined} onClick={() => onGo(l.id)} className={view === l.id ? "bg-muted font-medium" : "font-normal text-muted-foreground"}>
          {l.label}
        </Button>
      ))}
    </nav>
  );
}
