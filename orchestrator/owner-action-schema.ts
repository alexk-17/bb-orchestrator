import { z } from "zod";
import { fromJson } from "./blocks.ts";

export const ownerActionLine = (max: number) => z.string().min(1).max(max)
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) && !!value.trim(), "Use one nonblank line without control characters");
export const ownerActionCwd = ownerActionLine(4096)
  .regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/, "Use an absolute working directory")
  .refine((path) => path === path.trim(), "The working directory cannot start or end with spaces");
const routeSegment = ownerActionLine(160).regex(/^[\w-]+$/, "Use a single bb route segment");
const shellActionFields = {
  command: ownerActionLine(4096).describe("Exact command text. The owner presses Enter to run it."),
  host: ownerActionLine(160).optional().describe("bb host ID. Defaults to the action's existing host or the asker's machine."),
  cwd: ownerActionCwd.optional().describe("Absolute working directory on that host. Defaults to the host's home directory."),
  undo: ownerActionLine(300).optional(),
};
const bbTarget = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("thread"), threadId: routeSegment }),
  z.strictObject({ kind: z.literal("project"), projectId: routeSegment }),
  z.strictObject({
    kind: z.literal("page"),
    subPath: ownerActionLine(300).regex(/^[\w@-]+(?:\/[\w@-]+)*$/).optional().describe("Subpath of the Orchestrator panel, such as alerts. Omit it to open Projects."),
  }),
]);
export const ownerActionDetail = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("command"), ...shellActionFields }),
  z.strictObject({ kind: z.literal("interactive"), ...shellActionFields, steps: z.array(ownerActionLine(200)).min(1).max(3) }),
  z.strictObject({ kind: z.literal("link"), url: z.httpUrl().max(2048), undo: ownerActionLine(300).optional() }),
  z.strictObject({ kind: z.literal("paste"), name: ownerActionLine(160).describe("Secrets request name only. Leave the value in the Secrets form."), undo: ownerActionLine(300).optional() }),
  z.strictObject({ kind: z.literal("bb"), target: bbTarget, step: ownerActionLine(200), undo: ownerActionLine(300).optional() }),
]);
export const humanOnly = z.enum(["signin_mfa", "owner_terminal", "settings_install", "secrets_paste", "owner_permission"]);
export const ownerActionGuidance = "Owner actions are only for steps only a human can do. Send approvals, reviews and decisions to the CoS as a message (orch_send).";
export const humanOnlyHelp = `Provide human_only: ${humanOnly.options.join(", ")}.`;

export const ownerRequestFields = {
  due_at: z.preprocess((value) => fromJson(value, true), z.union([
    z.number().int().min(0).max(8.64e15),
    z.iso.datetime({ offset: true }).transform((value) => Date.parse(value)),
  ]).nullable()).optional().describe("Deadline as an ISO timestamp or epoch milliseconds. Omit to keep the deadline or use null to clear it."),
  human_only: z.preprocess((value) => {
    if (typeof value !== "string" || !value.trimStart().startsWith('"')) return value;
    try { return JSON.parse(value); } catch { return value; }
  }, z.string({ error: `${ownerActionGuidance} ${humanOnlyHelp}` })).optional()
    .describe(`Required for new requests. ${humanOnlyHelp} owner_permission means a picker or grant in bb available only to the owner.`),
  rev: z.number().int().nonnegative().optional().describe("Current revision when updating an existing request"),
  key: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(300),
  url: z.httpUrl().max(2048).optional(),
  action: z.preprocess(fromJson, ownerActionDetail.optional()),
  manual: ownerActionLine(300).optional().describe("One-line reason the owner must do this manually when there is no command or link."),
};
