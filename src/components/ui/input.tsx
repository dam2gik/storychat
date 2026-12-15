import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        ref={ref}
        className={cn(
          "flex h-9 w-full rounded-lg border border-white/[0.09] bg-[#101012] px-3 py-1 text-[13px] text-zinc-100 placeholder:text-zinc-600 transition-colors focus-visible:outline-none focus-visible:border-white/[0.26] focus-visible:ring-1 focus-visible:ring-white/[0.12] disabled:cursor-not-allowed disabled:opacity-45",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
