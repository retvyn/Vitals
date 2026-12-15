import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[6px] border border-transparent px-1.5 py-0.5 font-mono text-[11px] leading-none font-normal tracking-[0.071em] uppercase whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground [a]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)] [a]:hover:bg-accent",
        destructive:
          "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)] [a]:hover:bg-destructive/15",
        outline:
          "bg-transparent text-foreground shadow-[var(--geist-shadow-subtle-2)] [a]:hover:bg-muted",
        terminal:
          "bg-card text-[var(--ink-terminal)] shadow-[var(--geist-shadow-subtle-2)]",
        pill:
          "rounded-full bg-card px-2 text-foreground shadow-[var(--geist-shadow-subtle-2)]",
        ghost:
          "rounded-[2px] text-muted-foreground hover:bg-muted hover:text-foreground",
        link:
          "rounded-none px-0 text-foreground underline-offset-4 hover:underline",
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
    />
  )
}

export { Badge, badgeVariants }
