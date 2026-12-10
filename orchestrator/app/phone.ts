// bb's own phone layout (its touch type scale and bottom bar, spec.md): a touch screen 767 px wide or less. A narrowed
// desktop window is not a phone, so what only a phone does (a project opening as a page) never follows a pane's width.
import { useSyncExternalStore } from "react";

export const PHONE_QUERY = "(max-width: 767px) and (pointer: coarse)";
export const PHONE_SHORT_SIDE_MAX = 500;
export const COARSE_PHONE_QUERY = `(pointer: coarse) and ((max-width: 767px) or (max-height: ${PHONE_SHORT_SIDE_MAX}px))`;

const media = () => (typeof matchMedia === "function" ? matchMedia(PHONE_QUERY) : null);
const subscribe = (f: () => void) => {
  const m = media();
  m?.addEventListener("change", f);
  return () => m?.removeEventListener("change", f);
};

/** Whether bb draws its phone layout now. */
export function useTouchPhone(): boolean {
  return useSyncExternalStore(subscribe, () => media()?.matches ?? false, () => false);
}

export function isCoarsePhone(coarse: boolean, width: number, height: number): boolean {
  return coarse && (width <= 767 || Math.min(width, height) <= PHONE_SHORT_SIDE_MAX);
}

const coarsePhoneMedia = () => (typeof matchMedia === "function" ? matchMedia(COARSE_PHONE_QUERY) : null);
const subscribeCoarsePhone = (f: () => void) => {
  const m = coarsePhoneMedia();
  m?.addEventListener("change", f);
  return () => m?.removeEventListener("change", f);
};

export function useCoarsePhone(): boolean {
  return useSyncExternalStore(subscribeCoarsePhone, () => coarsePhoneMedia()?.matches ?? false, () => false);
}

const coarse = () => (typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null);
const subscribeCoarse = (f: () => void) => {
  const m = coarse();
  m?.addEventListener("change", f);
  return () => m?.removeEventListener("change", f);
};

/** A touch screen of any width: an unfolded phone sideways is 890 px wide and still has a camera at its side. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribeCoarse, () => coarse()?.matches ?? false, () => false);
}

/** The row's mask: a fade only on a side with more to scroll to, so a row that fits shows whole. */
export function fadeOf(more: { left: boolean; right: boolean }): string {
  return `linear-gradient(to right, ${more.left ? "transparent, black 24px" : "black"}, ${more.right ? "black calc(100% - 32px), transparent" : "black"})`;
}
