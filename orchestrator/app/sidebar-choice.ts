/** The Sidebar open or as its icon rail, per browser, kept apart for a mouse and for touch. */
export const SIDEBAR_KEY = "orchestrator.sidebar.v1";
/** Touch's own key: a choice under SIDEBAR_KEY predates the touch default and was never made on touch. */
export const TOUCH_SIDEBAR_KEY = "orchestrator.sidebar.touch.v1";

type Store = Pick<Storage, "getItem" | "setItem">;
function local(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A mouse: open until the owner collapses it. Touch: the rail until the owner opens it there. */
export function loadRail(store: Store | null = local(), touch = false): boolean {
  try {
    const kept = store?.getItem(touch ? TOUCH_SIDEBAR_KEY : SIDEBAR_KEY);
    return touch ? kept !== "open" : kept === "rail";
  } catch {
    return touch;
  }
}

export function saveRail(rail: boolean, touch: boolean, store: Store | null = local()) {
  try {
    store?.setItem(touch ? TOUCH_SIDEBAR_KEY : SIDEBAR_KEY, rail ? "rail" : "open");
  } catch {
    // blocked storage: the choice lasts this visit only
  }
}

/** Which choice applies: touch's own only above bb's phone layout, which keeps the mouse's (open by default). */
export const railKind = (coarse: boolean, phone: boolean): "touch" | "fine" => (coarse && !phone ? "touch" : "fine");
