import type { BbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { ownerActionCwd, ownerActionDetail } from "../owner-action-schema.ts";
import type { OwnerAction } from "../contract.ts";

type Terminals = ReturnType<typeof useSdk>["terminals"];
type OpenTerminal = BbNavigate["experimental_openTerminal"];
type Accept = (body: { id: string; rev: number; state: "accepted" }) => Promise<{ ok: boolean } | null>;

export function canOpenOwnerActionTerminal(terminals: Terminals | undefined, open: OpenTerminal | undefined) {
  return typeof terminals?.create === "function" && typeof terminals.input === "function" &&
    typeof terminals.close === "function" && typeof open === "function";
}

export async function openOwnerActionTerminal(
  row: OwnerAction,
  accept: Accept,
  terminals: Terminals,
  open: OpenTerminal,
  defaultCwd?: string,
): Promise<"unavailable" | "refused" | "opened"> {
  const parsed = ownerActionDetail.safeParse(row.action);
  if (!parsed.success || (parsed.data.kind !== "command" && parsed.data.kind !== "interactive") || !parsed.data.host) return "unavailable";
  const { command, host, cwd } = parsed.data;
  if (!(await accept({ id: row.id, rev: row.rev, state: "accepted" }))?.ok) return "refused";
  const directory = ownerActionCwd.safeParse(cwd ?? defaultCwd);
  if (!directory.success || !canOpenOwnerActionTerminal(terminals, open)) return "unavailable";
  const alphabet = "23456789abcdefghijkmnpqrstuvwxyz";
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => alphabet[byte % alphabet.length]).join("");
  const terminalId = `term_${suffix}`;
  let staged = false;
  try {
    const terminal = await terminals.create({ id: terminalId, scope: { kind: "host_path", hostId: host, cwd: directory.data }, start: { mode: "shell" }, cols: 120, rows: 32 });
    if (terminal.id !== terminalId || terminal.hostId !== host || terminal.initialCwd !== directory.data || terminal.status !== "running") return "unavailable";
    if (!(await open({ terminalId }))) return "unavailable";
    const bytes = new TextEncoder().encode(command);
    const dataBase64 = btoa(String.fromCharCode(...bytes));
    // Raw PTY input can trigger the owner's shell key bindings on printable keys.
    await terminals.input({ terminalId, dataBase64 });
    staged = true;
    return "opened";
  } catch {
    return "unavailable";
  } finally {
    if (!staged) await terminals.close({ terminalId, mode: "force" }).catch(() => {});
  }
}
