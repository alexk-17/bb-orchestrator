import { useLayoutEffect } from "react";
import { gate, useGate } from "./store.ts";
import { Button } from "./ui/button.tsx";

export function Sent() {
  const timing = gate.lock?.timing;
  useLayoutEffect(() => {
    timing?.collapsed();
  }, [timing]);
  return (
    <span role="status" className="text-sm text-muted-foreground">
      Sent
    </span>
  );
}

export function ActionError({ id, rev }: { id: string; rev?: number }) {
  useGate();
  const error = gate.error;
  if (error?.where !== id || !error.retry || (rev !== undefined && error.rev !== undefined && error.rev !== rev)) return null;
  return (
    <div role="alert" className="flex items-center gap-2 text-sm">
      <span>{error.message}</span>
      <Button variant="outline" size="sm" className="[@media(pointer:coarse)]:min-h-11" onClick={() => void error.retry?.()}>
        Retry
      </Button>
    </div>
  );
}
