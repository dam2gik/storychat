import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none transition-colors select-none",
  {
    variants: {
      variant: {
        default: "border-transparent bg-white/[0.09] text-zinc-200",
        secondary: "border-white/[0.08] bg-[#18181C] text-zinc-400",
        outline: "border-white/[0.12] bg-transparent text-zinc-300",
        amber: "border-amber-400/35 bg-amber-400/15 text-amber-200",
        "amber-solid": "border-transparent bg-amber-400 text-zinc-950 font-semibold",
        rose: "border-rose-500/40 bg-rose-600/20 text-rose-200",
        "rose-solid": "border-transparent bg-rose-600 text-white font-bold",
        emerald: "border-emerald-500/35 bg-emerald-500/15 text-emerald-200",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
