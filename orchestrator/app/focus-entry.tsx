// 2026-12-11: the small Projects header button opens the canonical Focus route, not a second session.
import { createContext, useContext } from "react";
import { Btn } from "./ui.tsx";
export const FocusEntry = createContext<(() => void) | null>(null);
export function FocusSwitch() {
  const open = useContext(FocusEntry);
  return open ? <Btn size="sm" data-focus-switch="" className="ml-2 shrink-0" onClick={open}>Deep Focus</Btn> : null;
}
