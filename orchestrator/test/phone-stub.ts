// app/phone.ts for a static render that must draw the phone's markup: a server render always reads "not a phone".
export * from "../app/phone.ts";

export const useTouchPhone = (): boolean => (globalThis as { __renderPhone?: boolean }).__renderPhone === true;
export const useCoarsePointer = useTouchPhone;
export const useCoarsePhone = useTouchPhone;
