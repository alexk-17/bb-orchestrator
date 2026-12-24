// bb's app SDK as the render tests see it: ThreadChat draws a marker naming its thread, the hooks return nothing.
import { createElement as h } from "react";

export const ThreadChat = ({ threadId }: { threadId: string }) => h("div", { "data-stub-thread-chat": threadId });
export const Markdown = ({ children }: { children?: unknown }) => h("div", null, children as never);
export const UrlLink = ({ children }: { children?: unknown }) => h("a", null, children as never);
export const experimental_SourceCode = () => null;
export const stubQueryResults: Record<string, unknown> = {};
export const stubQueryErrors: Record<string, unknown> = {};
export const experimental_useRpcQuery = (arg?: { method?: string }) => ({
  data: arg?.method ? stubQueryResults[arg.method] : undefined,
  error: arg?.method ? (stubQueryErrors[arg.method] ?? null) : null,
  isLoading: !(arg?.method && (arg.method in stubQueryResults || arg.method in stubQueryErrors)),
  refetch: async () => {},
});
export const useRealtime = () => {};
export const useBbNavigate = () => () => {};
export const useRpc = () => ({});
export const useSdk = () => ({
  threadSections: { list: async () => [] },
  plugins: { callRpc: async () => null },
});

export const stubComposers: unknown[] = [];
export const useComposers = () => stubComposers;
