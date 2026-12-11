import { useCallback, useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { WRITES, rpcContract, type ProjectBook, type pinBody, type unpinBody } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { useChangeNotice } from "./change-listener.ts";
import { useDetailQuery } from "./detail-query.ts";
import { dayStart } from "./source.ts";
import {
  ArrowUpRight,
  Copy,
  Ellipsis,
  ExternalLink,
  File,
  FileCode,
  FileText,
  GitPullRequest,
  Link2,
  PackageCheck,
  PanelRight,
  Pin,
  PinOff,
  Plus,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { openInBb, type Openable } from "./open-proof.ts";
import { KIND_TONES, css } from "./palette.ts";
import { panel } from "./refs.ts";
import { write } from "./store.ts";
import { styleHref } from "./style-href.ts";
import { Btn, PageError } from "./ui.tsx";
import { PINS_SHOWN, pinWhen } from "./kit.ts";

export type PinView = NonNullable<ProjectBook["pins"]>[number];
export type PinVisualType = "page" | "doc" | "deliverable" | "pr" | "link" | "unknown";

export interface PinVisual {
  type: PinVisualType;
  label: string;
  opensLabel: string;
  external: boolean;
}

const PR_URL_RE = /\/pull\/\d+(?:[/?#]|$)/i;
const HTML_PATH_RE = /\.html?$/i;

export function pinVisual(p: { kind: string; icon?: string | null; path?: string | null; url?: string | null }): PinVisual {
  if (p.kind === "deliverable" || p.icon === "box") {
    return { type: "deliverable", label: "Deliverable", opensLabel: "Opens deliverable", external: false };
  }
  if (p.kind === "link") {
    if (p.url && PR_URL_RE.test(p.url)) {
      return { type: "pr", label: "Pull request", opensLabel: "Opens PR", external: true };
    }
    return { type: "link", label: "Link", opensLabel: "Opens link", external: true };
  }
  if (p.kind === "file") {
    if (p.icon === "page" || (p.path && HTML_PATH_RE.test(p.path))) {
      return { type: "page", label: "HTML page", opensLabel: "Opens doc", external: false };
    }
    return { type: "doc", label: "Document", opensLabel: "Opens doc", external: false };
  }
  if (p.icon === "page") return { type: "page", label: "HTML page", opensLabel: "Opens doc", external: false };
  if (p.icon === "doc") return { type: "doc", label: "Document", opensLabel: "Opens doc", external: false };
  if (p.icon === "link") return { type: "link", label: "Link", opensLabel: "Opens link", external: true };
  return { type: "unknown", label: "Pinned item", opensLabel: "Opens item", external: false };
}

function PinTypeGlyph({ type }: { type: PinVisualType }) {
  switch (type) {
    case "page":
      return <FileCode className="size-3.5 shrink-0" aria-hidden />;
    case "doc":
      return <FileText className="size-3.5 shrink-0" aria-hidden />;
    case "deliverable":
      return <PackageCheck className="size-3.5 shrink-0" aria-hidden />;
    case "pr":
      return <GitPullRequest className="size-3.5 shrink-0" aria-hidden />;
    case "link":
      return <Link2 className="size-3.5 shrink-0" aria-hidden />;
    default:
      return <File className="size-3.5 shrink-0" aria-hidden />;
  }
}

export const pinsCss = /* css */ `
[data-pins] {
  container-type: inline-size;
  container-name: pinstrip;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  --pin-doc: ${css(KIND_TONES.doc)};
  --pin-page: ${css(KIND_TONES.output)};
  --pin-deliverable: ${css(KIND_TONES.deliverable)};
  --pin-pr: ${css(KIND_TONES.merge)};
  --pin-link: ${css(KIND_TONES.link)};
  --pin-unknown: ${css(KIND_TONES.inactive)};
}
[data-pins] .k-pins-h {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: var(--muted-foreground);
}
[data-pins] .k-pin {
  display: flex;
  align-items: center;
  flex: 1 1 280px;
  max-width: 480px;
  min-width: 0;
  min-height: 52px;
  padding: 2px 4px 2px 0;
}
[data-pins] .k-pin-open {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 46px;
  height: auto;
  padding: 6px 6px 6px 10px;
  text-align: left;
  font-weight: 400;
  white-space: normal;
}
[data-pins] .k-pin-more {
  flex: none;
}
[data-pins] .k-pin-icon {
  --pin-c: var(--pin-unknown);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  flex: none;
  color: var(--pin-c);
  background: color-mix(in srgb, var(--pin-c) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--pin-c) 28%, transparent);
}
[data-pins] .k-pin-icon[data-pin-type="doc"] { --pin-c: var(--pin-doc); }
[data-pins] .k-pin-icon[data-pin-type="page"] { --pin-c: var(--pin-page); }
[data-pins] .k-pin-icon[data-pin-type="deliverable"] { --pin-c: var(--pin-deliverable); }
[data-pins] .k-pin-icon[data-pin-type="pr"] { --pin-c: var(--pin-pr); }
[data-pins] .k-pin-icon[data-pin-type="link"] { --pin-c: var(--pin-link); }
[data-pins] .k-pin-icon[data-pin-type="unknown"] { --pin-c: var(--pin-unknown); }
[data-pins] .k-pin .k-pt {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
[data-pins] .k-pin-head {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  min-width: 0;
}
[data-pins] .k-pin-title {
  min-width: 0;
  flex: 1 1 auto;
  font-size: 13px;
  line-height: 17px;
  font-weight: 600;
  color: var(--foreground);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
[data-pins] .k-pin-cue-icon {
  margin-top: 2px;
  color: var(--muted-foreground);
  opacity: 0.78;
}
[data-pins] .k-pin-sub {
  min-width: 0;
  font-size: 11.5px;
  line-height: 15px;
  color: var(--muted-foreground);
  overflow-wrap: anywhere;
}
[data-pins] .k-pin[data-missing="true"] .k-pin-sub {
  color: var(--warning-text);
}
[data-pins] .k-rest {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
@container pinstrip (max-width: 440px) {
  [data-pins] .k-pins-h {
    flex-basis: 100%;
  }
  [data-pins] .k-pin {
    flex: 1 1 100%;
    max-width: 100%;
  }
}
@media (pointer: coarse) {
  [data-pins] .k-pin-open,
  [data-pins] .k-pin-more,
  [data-pins] .k-pin-add,
  [data-pins] .k-pins-more {
    min-height: 44px;
  }
  [data-pins] .k-pin-more,
  [data-pins] .k-pin-add {
    min-width: 44px;
  }
}
`;

export function pinTarget(p: PinView): Openable {
  if (p.kind === "file") return { hostId: p.hostId, path: p.path };
  if (p.kind === "deliverable" && p.deliverable) return panel("deliverables", `[data-deliverable="${p.deliverable}"], [data-tree-key="d:${p.deliverable}"]`, p.deliverable);
  return { url: p.url };
}

function PinCard({ p, slug, now, refetch, busy }: { p: PinView; slug: string; now: number; refetch: () => void; busy: boolean }) {
  const nav = useBbNavigate();
  const [failed, setFailed] = useState(false);
  const open = () => setFailed(p.missing && p.kind === "file" ? true : !openInBb(nav, pinTarget(p)));
  const unpin = () => {
    const body: z.input<typeof unpinBody> = { id: p.id };
    void write(WRITES.unpin, body, { kind: "other", where: `pins:${slug}`, after: refetch });
  };
  const vis = pinVisual(p);
  const where = p.path ?? p.url ?? p.deliverable ?? "";
  const hoverTitle = where && where !== p.title ? `${p.title}\n${where}` : p.title;
  const subText = failed ? "couldn't open it here" : `${vis.opensLabel} · ${pinWhen(p, now)}`;
  return (
    <div
      className="k-pin rounded-lg border bg-card hover:bg-accent/50"
      data-pin={p.id}
      data-pin-kind={p.kind}
      data-pin-type={vis.type}
      data-missing={p.missing ? "true" : "false"}
    >
      <Button
        variant="ghost"
        className="k-pin-open rounded-lg hover:bg-transparent"
        data-open-in-bb=""
        data-pin-open={p.id}
        title={hoverTitle}
        aria-label={`${vis.opensLabel}: ${p.title}`}
        onClick={open}
      >
        <span className="k-pin-icon" data-pin-type={vis.type} aria-hidden="true">
          <PinTypeGlyph type={vis.type} />
        </span>
        <span className="k-pt">
          <span className="k-pin-head">
            <span className="k-pin-title">{p.title}</span>
            {vis.external ? (
              <ExternalLink className="k-pin-cue-icon size-3 shrink-0" aria-hidden />
            ) : (
              <ArrowUpRight className="k-pin-cue-icon size-3 shrink-0" aria-hidden />
            )}
          </span>
          <span className="k-pin-sub">{subText}</span>
        </span>
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Btn
            tone="ghost"
            size="sm"
            className="k-pin-more [@media(pointer:coarse)]:size-11"
            icon={<Ellipsis aria-hidden />}
            data-pin-more={p.id}
            aria-label={`More for ${p.title}`}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={p.title}>
          <DropdownMenuItem data-pin-menu-open={p.id} onSelect={open}>
            <PanelRight aria-hidden />
            Open
          </DropdownMenuItem>
          <DropdownMenuItem data-pin-copy={p.id} onSelect={() => void navigator.clipboard?.writeText(where).catch(() => {})}>
            <Copy aria-hidden />
            {p.kind === "link" ? "Copy link" : p.kind === "deliverable" ? "Copy id" : "Copy path"}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={busy} data-unpin={p.id} onSelect={unpin}>
            <PinOff aria-hidden />
            {`Unpin from ${slug}`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PinForm({ slug, refetch, onClose, busy }: { slug: string; refetch: () => void; onClose: () => void; busy: boolean }) {
  const [target, setTarget] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = target.trim();
    if (!t) return;
    const body: z.input<typeof pinBody> = { slug, target: t };
    const out = await write(WRITES.pin, body, { kind: "other", where: `pins:${slug}`, after: refetch });
    if (out?.ok) {
      setTarget("");
      onClose();
    }
  };
  return (
    <form className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2" data-pin-form={slug} onSubmit={(e) => void submit(e)}>
      <Input
        className="min-w-0 flex-[1_1_220px] [@media(pointer:coarse)]:h-11"
        autoFocus
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        onKeyDown={(e) => (e.key === "Escape" ? onClose() : undefined)}
        placeholder="Paste a path or a link"
        aria-label={`Pin a document to ${slug}`}
        data-pin-input={slug}
      />
      <Btn type="submit" tone="primary" className="[@media(pointer:coarse)]:min-h-11" data-pin-submit={slug} disabled={busy || !target.trim()}>
        <Pin className="size-3.5 shrink-0" aria-hidden />
        Pin
      </Btn>
      <Btn tone="ghost" className="[@media(pointer:coarse)]:min-h-11" onClick={onClose}>
        Cancel
      </Btn>
      <span className="basis-full text-xs text-muted-foreground">A file in the project's folders, a link, or a deliverable.</span>
    </form>
  );
}

export function PinStrip({ slug, pins, now, refetch, busy, adding, setAdding }: { slug: string; pins: PinView[]; now: number; refetch: () => void; busy: boolean; adding: boolean; setAdding: (x: boolean) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? pins : pins.slice(0, PINS_SHOWN);
  const rest = pins.length - shown.length;
  return (
    <>
      {pins.length ? (
        <div className={all ? "k-pins all" : "k-pins"} data-pins={slug} data-pin-count={pins.length}>
          <style href={styleHref("orch-kit-pins", pinsCss)} precedence="default">
            {pinsCss}
          </style>
          <span className="k-pins-h">
            <Pin className="size-3.5 shrink-0" aria-hidden />
            Pinned
          </span>
          {shown.map((p) => (
            <PinCard key={p.id} p={p} slug={slug} now={now} refetch={refetch} busy={busy} />
          ))}
          <span className="k-rest">
            {rest > 0 ? (
              <Btn tone="ghost" size="sm" className="k-pins-more text-muted-foreground" data-pins-more={rest} onClick={() => setAll(true)}>
                +{rest} more
              </Btn>
            ) : all && pins.length > PINS_SHOWN ? (
              <Btn tone="ghost" size="sm" className="k-pins-more text-muted-foreground" onClick={() => setAll(false)}>
                fewer
              </Btn>
            ) : null}
            <Btn
              tone="ghost"
              size="sm"
              className="k-pin-add [@media(pointer:coarse)]:size-11"
              icon={<Plus aria-hidden />}
              data-pin-add={slug}
              aria-label="Pin a document"
              title="Pin a document"
              onClick={() => setAdding(true)}
            />
          </span>
        </div>
      ) : null}
      {adding ? <PinForm slug={slug} refetch={refetch} onClose={() => setAdding(false)} busy={busy} /> : null}
      <PageError where={`pins:${slug}`} />
    </>
  );
}

export function ProjectPins({ slug, now, busy, pinning, setPinning }: { slug: string; now: number; busy: boolean; pinning: boolean; setPinning: (x: boolean) => void }) {
  const q = useDetailQuery({ contract: rpcContract, method: "projectBook", input: { slug, dayStart: dayStart(now) } });
  const refetch = useRef(q.refetch);
  refetch.current = q.refetch;
  useChangeNotice(
    useCallback((n: unknown) => void (touches(n, "projectBook") && refetch.current()), []),
  );
  const reload = () => void refetch.current();
  return (
    <div className="contents" data-book={slug}>
      <PinStrip slug={slug} pins={q.data?.pins ?? []} now={now} refetch={reload} busy={busy} adding={pinning} setAdding={setPinning} />
    </div>
  );
}
