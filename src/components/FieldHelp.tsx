import * as Tooltip from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";

export function FieldHelp({ label, children }: { label: string; children: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={`${label} 도움말`}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:text-amber-200 focus-visible:ring-1 focus-visible:ring-amber-300"
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="right" sideOffset={8} collisionPadding={12}
          className="z-[100] max-w-[min(300px,calc(100vw-24px))] rounded-lg border border-white/15 bg-zinc-900 px-3 py-2.5 text-[12px] leading-relaxed text-zinc-100 shadow-xl break-keep">
          {children}
          <Tooltip.Arrow className="fill-zinc-900" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
