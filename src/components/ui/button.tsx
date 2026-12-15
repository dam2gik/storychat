import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50 disabled:pointer-events-none disabled:opacity-40 cursor-pointer select-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-zinc-100 text-zinc-950 font-semibold hover:bg-white shadow-sm",
        secondary:
          "bg-white/[0.07] text-zinc-200 border border-white/[0.08] hover:bg-white/[0.13] hover:text-white",
        outline:
          "bg-[#17171B] text-zinc-200 border border-white/[0.09] hover:bg-white/[0.08] hover:border-white/[0.18] hover:text-white",
        ghost: "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100",
        amber:
          "bg-amber-400/15 text-amber-200 border border-amber-400/35 hover:bg-amber-400/25",
        "amber-solid":
          "bg-amber-400 text-zinc-950 font-semibold hover:bg-amber-300 shadow-sm",
        destructive:
          "bg-rose-950/35 text-rose-300 border border-rose-500/30 hover:bg-rose-950/60 hover:text-rose-200",
        "destructive-ghost":
          "text-zinc-400 hover:text-rose-400 hover:bg-rose-500/12",
      },
      size: {
        default: "h-9 px-3.5",
        sm: "h-8 px-3 text-[12px]",
        xs: "h-6 px-2 rounded-md text-[11px]",
        lg: "h-10 px-5 rounded-xl text-[13px]",
        icon: "h-8 w-8",
        "icon-sm": "h-7 w-7 rounded-md",
        "icon-xs": "h-6 w-6 rounded-md",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type ?? "button"}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
