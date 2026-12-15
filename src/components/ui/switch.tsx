import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

export interface SwitchProps
  extends React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root> {
  tone?: "amber" | "rose" | "default";
}

const Switch = React.forwardRef<
  React.ComponentRef<typeof SwitchPrimitive.Root>,
  SwitchProps
>(({ className, tone = "amber", ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-[18px] w-[32px] shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50 disabled:cursor-not-allowed disabled:opacity-45 data-[state=unchecked]:bg-white/[0.12]",
      tone === "amber" && "data-[state=checked]:bg-amber-400",
      tone === "rose" && "data-[state=checked]:bg-rose-500",
      tone === "default" && "data-[state=checked]:bg-zinc-100",
      className
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block h-3.5 w-3.5 rounded-full shadow-sm ring-0 transition-transform data-[state=checked]:translate-x-[14px] data-[state=unchecked]:translate-x-[1px]",
        tone === "rose"
          ? "bg-white"
          : "bg-zinc-950 data-[state=unchecked]:bg-zinc-300"
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = SwitchPrimitive.Root.displayName;

export { Switch };
