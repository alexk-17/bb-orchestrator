// bb's app SDK as the render tests see it: ThreadChat draws a marker naming its thread, the hooks return nothing.
import { createElement as h } from "react";

export const ThreadChat = ({ threadId }: { threadId: string }) => h("div", { "data-stub-thread-chat": threadId });
export const Markdown = ({ children }: { children?: unknown }) => h("div", null, children as never);
export const UrlLink = ({ children }: { children?: unknown }) => h("a", null, children as never);
export const experimental_SourceCode = () => null;
export const experimental_useRpcQuery = () => ({ data: undefined, error: null, isLoading: true, refetch: async () => {} });
export const useRealtime = () => {};
export const useBbNavigate = () => () => {};
export const useRpc = () => ({});
export const useSdk = () => ({});
