import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { rpcContract } from "../contract.ts";
import { styleHref } from "./style-href.ts";
import { Button } from "./ui/button.tsx";
import { KEYMAP } from "./keys.ts";
import { HOW_IT_WORKS } from "./guide.ts";
import { keyState, emitKeys, useKeys } from "./key-state.ts";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Kbd } from "./ui/kbd.tsx";
import { Table, TableBody, TableCell, TableRow } from "./ui/table.tsx";

export const keysCss = `
[data-orch] [data-card][data-selected], [data-orch] [data-deliverable][data-selected] { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 8px; }
[data-orch] [data-key] { position: relative; }
[data-orch] [data-key]::after { content: attr(data-key); position: absolute; top: -8px; left: -6px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; font-size: 12px; font-weight: 500; line-height: 16px; text-align: center; background: var(--primary); color: var(--primary-foreground); pointer-events: none; }
`;

export function ShortcutUi({ onGo }: { onGo: (view: string) => void }) {
  useKeys();
  const config = experimental_useRpcQuery({ contract: rpcContract, method: "config", input: null });
  const inUse = new Set(config.data?.shown ?? []);
  return (
    <>
      <style href={styleHref("orch-keys", keysCss)} precedence="default">
        {keysCss}
      </style>
      {keyState.note ? (
        <div role="status" data-key-note="" className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-sm text-background shadow-lg">
          {keyState.note}
        </div>
      ) : null}
      <Dialog
        open={keyState.help}
        onOpenChange={(open) => {
          keyState.help = open;
          emitKeys();
        }}
      >
        <DialogContent data-key-help="" className="max-h-[min(88vh,calc(100dvh_-_2rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom)))]">
          <DialogHeader>
            <DialogTitle className="text-base">Keyboard shortcuts</DialogTitle>
            <DialogDescription>Single keys are off while you type in a box. Esc closes this.</DialogDescription>
          </DialogHeader>
          <Table>
            <TableBody>
              {KEYMAP.map((k) => (
                <TableRow key={k.keys} className="hover:bg-transparent">
                  <TableCell className="w-0 align-top">
                    <Kbd>{k.keys}</Kbd>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {k.does}
                    <span className="text-muted-foreground"> · {k.where}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {[
              { sub: HOW_IT_WORKS.id, label: HOW_IT_WORKS.label, show: true },
              { sub: "multiplayer", label: "Set up Multiplayer", show: !inUse.has("multiplayer") },
              { sub: "coderabbit", label: "Set up CodeRabbit", show: !inUse.has("coderabbit") },
            ]
              .filter((l) => l.show)
              .map((l) => (
                <Button
                  key={l.sub}
                  variant="link"
                  className="h-auto justify-start p-0"
                  data-open-view={l.sub}
                  onClick={() => {
                    keyState.help = false;
                    emitKeys();
                    onGo(l.sub);
                  }}
                >
                  {l.label}
                </Button>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
