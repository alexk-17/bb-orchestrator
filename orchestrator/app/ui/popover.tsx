import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { OverlayBoundary, PORTAL, cn } from "./utils.ts"

// shadcn's Popover. As the menus have: the portal carries bb's plugin marks (utils.ts PORTAL), it stays inside
// OverlayBoundary, and there is no entry or exit animation (nothing under the pointer moves between a press and its release).
function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const boundary = React.useContext(OverlayBoundary) ?? undefined
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        {...PORTAL}
        data-slot="popover-content"
        collisionBoundary={boundary}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-h-(--radix-popover-content-available-height) w-72 origin-(--radix-popover-content-transform-origin) overflow-y-auto rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
