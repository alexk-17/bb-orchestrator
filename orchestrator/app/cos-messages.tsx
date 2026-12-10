import type { z } from "zod";
import { WRITES, type FeedMsg, type feedResendBody } from "../contract.ts";
import { gate, write } from "./store.ts";
import { Button } from "./ui/button.tsx";
import { cx } from "./ui.tsx";

export function nameOf(address: string, cosTitle: string): { name: string; sub: string | null } {
  if (address === "person") return { name: "You", sub: null };
  if (address === "cos") return { name: cosTitle || "Chief of Staff", sub: null };
  if (address === "steward") return { name: "Steward", sub: "the runner" };
  if (address.startsWith("lead:")) return { name: "Lead", sub: address.slice(5) };
  return { name: address, sub: null };
}

export function MsgState({ m, where, after }: { m: FeedMsg; where: string; after: () => void }) {
  const resend = () => {
    if (gate.lock) return;
    void write(WRITES.feedResend, { id: m.id } satisfies z.input<typeof feedResendBody>, { kind: "other", where, after });
  };
  return (
    <p className="m-0 mt-1 text-xs text-muted-foreground" data-msg-state={m.state ?? ""} data-msg={m.id}>
      {m.rev ? <>on rev {m.rev} · </> : null}
      <span className={cx(m.tone === "ok" && "text-(--success)", m.tone === "warn" && "text-(--warning-text)")}>
        {m.state}
        {m.tone === "ok" ? " ✓" : ""}
      </span>
      {m.resend ? (
        <>
          {" · "}
          <Button type="button" variant="link" className="h-auto p-0 font-normal whitespace-normal text-xs text-muted-foreground underline" data-resend={m.id} disabled={gate.lock !== null} onClick={resend}>
            Resend
          </Button>
        </>
      ) : null}
    </p>
  );
}
