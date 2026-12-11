import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./utils.ts"
import { Slot } from "radix-ui"

// `dark:` is written `[&:is(.dark_*)]:`, bb's dark theme (the .dark class; see utils.ts)
const badgeVariants = cva(
  "inline-flex min-h-5 min-w-5 w-fit max-w-full shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-1.5 py-0 text-[11px] leading-[16px] [&>span]:[text-box:trim-both_cap_alphabetic] [&>span]:overflow-x-clip [&>span]:overflow-y-visible font-medium [overflow-wrap:break-word] transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&:is(.dark_*)]:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 [&:is(.dark_*)]:bg-destructive/60 [&:is(.dark_*)]:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {asChild ? children : textRuns(children)}
    </Comp>
  )
}

// Text is trimmed to its cap height only inside a box, so each run of bare text gets a span to centre it optically.
function textRuns(children: React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = []
  let run = ""
  const flush = () => {
    if (run) out.push(<span key={`t${out.length}`}>{run}</span>)
    run = ""
  }
  for (const c of React.Children.toArray(children)) {
    if (typeof c === "string" || typeof c === "number") run += String(c)
    else {
      flush()
      out.push(c)
    }
  }
  flush()
  return out
}

export { Badge, badgeVariants }
