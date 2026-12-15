import * as React from "react";
import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      ref={ref}
      className={cn(
        "flex w-full rounded-lg border border-white/[0.09] bg-[#101012] px-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-600 leading-relaxed transition-colors focus-visible:outline-none focus-visible:border-white/[0.26] focus-visible:ring-1 focus-visible:ring-white/[0.12] disabled:cursor-not-allowed disabled:opacity-45 resize-y",
        className
      )}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export { Textarea };
