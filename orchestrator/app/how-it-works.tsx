import { useDetailQuery } from "./detail-query.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Markdown, experimental_copyToClipboard } from "@get-bb/plugin-sdk/app";
import { Copy } from "lucide-react";
import { GUIDE_IMAGE, WRITE_BASE, rpcContract } from "../contract.ts";
import { PLUGIN_SETTINGS_HREF } from "./addons.ts";
import { STARTER_PROMPTS, copyStarterPrompt, guideSections } from "./guide.ts";
import { CompactBar } from "./reply-composer.tsx";
import { rootOf, type Route } from "./route.ts";
import { Button } from "./ui/button.tsx";
import { ReadState } from "./ui.tsx";

function StarterPrompt({ prompt }: { prompt: (typeof STARTER_PROMPTS)[number] }) {
  const [status, setStatus] = useState("");
  const preview = useRef<HTMLDetailsElement>(null);

  const copy = async () => {
    if (await copyStarterPrompt(prompt, experimental_copyToClipboard)) {
      setStatus("Copied");
      return;
    }
    if (preview.current) preview.current.open = true;
    setStatus("Copy unavailable. Select the prompt to copy it.");
  };

  return (
    <article className="min-w-0 rounded-lg border bg-card p-3" data-starter-prompt={prompt.id}>
      <h3 className="m-0 text-sm font-medium">{prompt.title}</h3>
      <p className="mt-1 mb-2 text-sm text-muted-foreground">{prompt.when}</p>
      <CompactBar
        field={
          <details ref={preview} className="min-w-0">
            <summary className="w-fit cursor-pointer py-2 text-sm text-muted-foreground [@media(pointer:coarse)]:flex [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:items-center">View prompt</summary>
            <pre className="mt-1 rounded-md border bg-muted/40 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{prompt.text}</pre>
          </details>
        }
        actions={
          <Button type="button" variant="outline" size="sm" className="[@media(pointer:coarse)]:min-h-11" aria-label={`Copy: ${prompt.title}`} onClick={() => void copy()}>
            <Copy />Copy
          </Button>
        }
      >
        <span role="status" className={status ? "text-xs text-muted-foreground" : "sr-only"}>{status}</span>
      </CompactBar>
    </article>
  );
}

export function HowItWorks({ section, onOpenRoute }: { section?: string; onOpenRoute?: (route: Route) => void }) {
  const q = useDetailQuery({ contract: rpcContract, method: "howItWorks", input: null });
  const root = useRef<HTMLDivElement>(null);

  const jump = useCallback((id?: string) => {
    const target = id ? root.current?.querySelector<HTMLElement>(`[data-guide-section="${CSS.escape(id)}"]`) : root.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, []);

  const ready = !!q.data;
  useEffect(() => {
    if (ready) jump(section);
  }, [jump, section, ready]);

  if (!q.data) return <ReadState q={q} what="the guide" />;

  const [intro, ...sections] = guideSections(q.data.markdown);
  return (
    <div ref={root} tabIndex={-1} data-how-it-works="" className="min-w-0 [container-type:inline-size] focus:outline-none [&_code]:wrap-anywhere">
      <Markdown content={intro!.body} />
      <nav aria-label="Guide sections" className="my-4 flex flex-wrap gap-2">
        {sections.filter((entry) => entry.jump).map(({ id, label }) => (
          <Button key={id} type="button" variant="outline" size="sm" className="[@media(pointer:coarse)]:min-h-11" onClick={() => id && jump(id)}>{label}</Button>
        ))}
      </nav>
      {sections.map(({ id, body, label }) => (
        <section key={id} tabIndex={-1} aria-label={label} data-guide-section={id} className="min-w-0 scroll-mt-3 border-t py-4 focus:outline-none">
          <Markdown content={body.replace(`(${GUIDE_IMAGE.slice(1)})`, `(${WRITE_BASE}${GUIDE_IMAGE})`)} />
          {id === "starter-prompts" ? (
            <div className="mt-3 grid gap-2 @min-[590px]:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => <StarterPrompt key={prompt.id} prompt={prompt} />)}
            </div>
          ) : null}
          {id === "how-agents-work-and-wake" && onOpenRoute ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
                data-guide-open="settings/wake-rules"
                onClick={() => onOpenRoute({ view: "settings", path: ["wake-rules"], params: {} })}
              >
                Open Wake rules in Settings
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
                data-guide-open="settings/profiles"
                onClick={() => onOpenRoute({ view: "settings", path: ["profiles"], params: {} })}
              >
                Open Profiles in Settings
              </Button>
            </div>
          ) : null}
          {id === "set-up-coderabbit" && onOpenRoute ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
                data-guide-open="coderabbit"
                onClick={() => onOpenRoute(rootOf("coderabbit"))}
              >
                Open CodeRabbit setup
              </Button>
            </div>
          ) : null}
          {id === "set-up-multiplayer" && onOpenRoute ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
                data-guide-open="multiplayer"
                onClick={() => onOpenRoute(rootOf("multiplayer"))}
              >
                Open Multiplayer setup
              </Button>
            </div>
          ) : null}
          {id === "set-up-focus" || id === "set-up-cloud" || id === "set-up-game-boy" ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                asChild
                variant="outline"
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
              >
                <a href={PLUGIN_SETTINGS_HREF} data-guide-open={`plugin-settings-${id}`}>
                  Open plugin settings
                </a>
              </Button>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
