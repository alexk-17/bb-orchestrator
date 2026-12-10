import type { ReactNode } from "react";
import { CompactBar, ReplyField } from "./reply-composer.tsx";
import { LoaderCircle } from "lucide-react";
import { Button } from "./ui/button.tsx";

export function OwnerReply({
  label,
  className = "",
  value,
  setValue,
  maxLength,
  disabled,
  armed,
  send,
  actions,
  hint,
  hintId,
  sendLast = false,
  busy = false,
}: {
  label: string;
  className?: string;
  value: string;
  setValue: (v: string) => void;
  maxLength: number;
  disabled: boolean;
  armed: boolean;
  send: () => void;
  actions: ReactNode;
  hint?: ReactNode;
  hintId?: string;
  sendLast?: boolean;
  busy?: boolean;
}) {
  return (
    <CompactBar
      className={`owner-reply @container w-full [&_[data-bar-row]]:items-center @max-sm:[&_[data-bar-row]]:grid-cols-1 ${className}`}
      field={
        <ReplyField
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          disabled={disabled}
          aria-label={label}
          aria-describedby={hintId}
          placeholder="Write a reply…"
          onKeyDown={sendLast ? (e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!disabled && armed && value.trim()) send();
            }
          } : undefined}
          maxLength={maxLength}
          className="w-full min-h-8 py-1 placeholder-shown:h-auto [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:max-h-[132px] [@media(pointer:coarse)]:py-2.5 [@media(pointer:coarse)]:overflow-y-auto [@media(pointer:coarse)]:placeholder-shown:h-11 [@media(pointer:coarse)]:placeholder-shown:overflow-hidden"
        />
      }
      actions={
        <>
          {sendLast && actions}
          <Button
            size="sm"
            disabled={disabled || !value.trim()}
            data-armed={armed}
            onClick={send}
            {...(busy ? { "data-busy": "", "aria-busy": true } : {})}
            className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          >
            {busy && <LoaderCircle className="move-spin" aria-hidden />}
            Send
          </Button>
          {!sendLast && actions}
        </>
      }
    >
      {hint}
    </CompactBar>
  );
}
