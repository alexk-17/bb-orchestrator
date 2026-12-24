import type { ComponentProps } from "react";
import { Button } from "./button.tsx";
import { cn } from "./utils.ts";

// Compact, wrapping text control for dense chat cards. Keep BB's focus and disabled states.
export function VisualButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="xs" className={cn("block h-auto min-w-0 shrink p-0 font-normal whitespace-normal", className)} {...props} />
  );
}
