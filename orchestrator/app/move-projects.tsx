import { touches } from "../change-notice.ts";
import { rpcContract } from "../contract.ts";
import { useChangeNotice } from "./change-listener.ts";
import { DesktopProjects, type DesktopProjectsProps } from "./desktop-projects.tsx";
import { useDetailQuery } from "./detail-query.ts";
import { Skeleton } from "./ui/skeleton.tsx";

export type MoveProjectsProps = Omit<DesktopProjectsProps, "boardTasksByProject" | "unfiledByProject">;

export function MoveSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-3 p-4" role="status" aria-busy="true">
      <span className="sr-only">Loading the projects…</span>
      <Skeleton className="h-5 w-32" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2 rounded-lg border p-3.5" aria-hidden>
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-7 rounded-md" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-3.5 w-3/4" />
          <div className="grid grid-cols-5 gap-1.5 pt-1">
            {[0, 1, 2, 3, 4].map((s) => (
              <Skeleton key={s} className="h-1.5 w-full rounded-full" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function MoveProjects(live: MoveProjectsProps) {
  const board = useDetailQuery({ contract: rpcContract, method: "workBoard", input: {} });
  useChangeNotice((n) => {
    if (touches(n, "workBoard")) void board.refetch();
  });
  const boardTasksByProject = new Map(
    (board.data?.projects ?? []).map((p) => [p.slug, p.tasks.filter((t) => t.column !== "shipped")] as const),
  );
  const unfiledByProject = new Map((board.data?.projects ?? []).map((p) => [p.slug, p.unfiled] as const));
  return <DesktopProjects {...live} boardTasksByProject={boardTasksByProject} unfiledByProject={unfiledByProject} />;
}
