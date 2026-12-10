import { useMemo, useEffect, useRef } from "react";
import { useRealtime } from "@get-bb/plugin-sdk/app";
import { CHANGED_CHANNEL } from "../contract.ts";
import { mergeNotices } from "../change-notice.ts";

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function noticeDelivery(onNotice: (notice: unknown) => void, isHidden: () => boolean, live = false, refreshOnShow = false) {
  let missed: { notice: unknown } | null = null;
  let wasHidden = isHidden();
  return {
    receive(n: unknown) {
      if (!live && isHidden()) {
        wasHidden = true;
        missed = { notice: missed ? mergeNotices(missed.notice, n) : n };
      } else onNotice(n);
    },
    visibility() {
      if (isHidden()) {
        wasHidden = true;
        return;
      }
      const refresh = !live && (missed || (refreshOnShow && wasHidden));
      wasHidden = false;
      const notice = refreshOnShow ? null : missed?.notice;
      missed = null;
      if (refresh) onNotice(notice);
    },
  };
}

export function useChangeNotice(onNotice: (notice: unknown) => void, opts: { whileHidden?: boolean; refreshOnShow?: boolean } = {}): void {
  const latest = useRef(onNotice);
  latest.current = onNotice;
  const delivery = useMemo(() => noticeDelivery(n => latest.current(n), hidden, opts.whileHidden, opts.refreshOnShow), [opts.whileHidden, opts.refreshOnShow]);
  useRealtime(CHANGED_CHANNEL, delivery.receive);
  useResume(delivery.visibility, !opts.whileHidden);
}

export function useVisibleRefresh(refresh: () => void, enabled = true) {
  const latest = useRef(refresh);
  latest.current = refresh;
  const delivery = useMemo(() => noticeDelivery(() => { if (enabled) latest.current(); }, hidden, false, true), [enabled]);
  useResume(delivery.visibility, enabled);
  return useMemo(() => () => delivery.receive(null), [delivery]);
}

function useResume(resume: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, [resume, enabled]);
}

export function boardRefresh(refresh: () => void, isHidden: () => boolean, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  const delivery = noticeDelivery(() => { stop(); refresh(); }, isHidden, false, true);
  const now = () => delivery.receive(null);
  return {
    now, stop, visibility: delivery.visibility,
    notice() {
      stop();
      if (isHidden()) now();
      else timer = setTimeout(now, delay);
    },
  };
}

export function useBoardRefresh(read: () => void, delay: number) {
  const latest = useRef(read);
  latest.current = read;
  const schedule = useMemo(() => boardRefresh(() => latest.current(), hidden, delay), [delay]);
  useResume(schedule.visibility, true);
  useEffect(() => schedule.stop, [schedule]);
  return schedule.notice;
}
