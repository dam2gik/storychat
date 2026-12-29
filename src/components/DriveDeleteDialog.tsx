import React, { useState } from "react";
import { Cloud, CloudOff, HardDrive, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface DriveDeleteDialogProps {
  open: boolean;
  totalCount: number;
  driveSyncedCount: number;
  onClose: () => void;
  onDeleteLocalOnly: () => Promise<void>;
  onDeleteLocalAndDrive: () => Promise<void>;
}

export const DriveDeleteDialog: React.FC<DriveDeleteDialogProps> = ({
  open,
  totalCount,
  driveSyncedCount,
  onClose,
  onDeleteLocalOnly,
  onDeleteLocalAndDrive,
}) => {
  const [busyMode, setBusyMode] = useState<"local" | "both" | null>(null);

  const run = async (mode: "local" | "both") => {
    if (busyMode) return;
    setBusyMode(mode);
    try {
      if (mode === "local") {
        await onDeleteLocalOnly();
      } else {
        await onDeleteLocalAndDrive();
      }
      onClose();
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busyMode && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[14.5px]">
            <Cloud className="w-4 h-4 text-sky-300 shrink-0" />
            <span>Google Drive에도 올라가 있는 이미지예요</span>
          </DialogTitle>
          <DialogDescription className="text-[12px] text-zinc-400 leading-relaxed pt-1">
            {totalCount === 1
              ? "이 이미지는 Google Drive에도 업로드되어 있어요. 어디까지 삭제할까요?"
              : `선택한 ${totalCount}장 중 ${driveSyncedCount}장이 Google Drive에 업로드되어 있어요. 어디까지 삭제할까요?`}
          </DialogDescription>
        </DialogHeader>

        <div className="px-5 pb-5 pt-2 space-y-2">
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => void run("local")}
            className="w-full flex items-center gap-3 p-3 rounded-xl bg-[#16161B] hover:bg-[#1E1E25] border border-white/[0.08] text-left transition cursor-pointer disabled:opacity-50"
          >
            <div className="w-8 h-8 rounded-lg bg-zinc-800/80 flex items-center justify-center shrink-0">
              {busyMode === "local" ? (
                <Loader2 className="w-4 h-4 animate-spin text-zinc-200" />
              ) : (
                <HardDrive className="w-4 h-4 text-zinc-200" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-zinc-100">
                PC(로컬)에서만 삭제
              </div>
              <div className="text-[11px] text-zinc-400">
                Google Drive에 올라간 사본은 그대로 유지돼요.
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => void run("both")}
            className="w-full flex items-center gap-3 p-3 rounded-xl bg-rose-950/30 hover:bg-rose-950/50 border border-rose-500/30 text-left transition cursor-pointer disabled:opacity-50"
          >
            <div className="w-8 h-8 rounded-lg bg-rose-500/15 flex items-center justify-center shrink-0">
              {busyMode === "both" ? (
                <Loader2 className="w-4 h-4 animate-spin text-rose-300" />
              ) : (
                <CloudOff className="w-4 h-4 text-rose-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-rose-200 flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5" />
                <span>PC + Google Drive 모두 삭제</span>
              </div>
              <div className="text-[11px] text-rose-200/75">
                로컬 파일과 Google Drive 파일을 함께 삭제해요.
              </div>
            </div>
          </button>

          <div className="flex justify-end pt-1">
            <Button
              size="xs"
              variant="ghost"
              disabled={Boolean(busyMode)}
              onClick={onClose}
              className="text-zinc-400 hover:text-zinc-100"
            >
              취소
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
