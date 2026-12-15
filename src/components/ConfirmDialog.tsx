import React from "react";
import { AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export interface ConfirmDialogState {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

interface ConfirmDialogProps {
  state: ConfirmDialogState | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  state,
  onConfirm,
  onCancel,
}) => {
  return (
    <Dialog open={Boolean(state)} onOpenChange={(open) => !open && onCancel()}>
      {state && (
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {state.destructive && (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span>{state.title}</span>
            </DialogTitle>
            <DialogDescription className="pt-1 text-[12.5px] text-zinc-300">
              {state.description}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onCancel}>
              {state.cancelLabel || "취소"}
            </Button>
            <Button
              size="sm"
              variant={state.destructive ? "destructive" : "default"}
              onClick={onConfirm}
              autoFocus
            >
              {state.confirmLabel || "확인"}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
};
