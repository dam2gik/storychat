import React from "react";
import { Download, ExternalLink, Loader2, Sparkles } from "lucide-react";
import type { UpdateInfo, UpdateProgressPayload } from "../types";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface UpdateModalProps {
  open: boolean;
  updateInfo: UpdateInfo | null;
  progress: UpdateProgressPayload | null;
  isInstalling: boolean;
  error: string | null;
  onClose: () => void;
  onInstall: () => Promise<void>;
  onOpenReleasePage: (url: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  updateInfo,
  progress,
  isInstalling,
  error,
  onClose,
  onInstall,
  onOpenReleasePage,
}) => {
  if (!updateInfo) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isInstalling) onClose();
      }}
    >
      <DialogContent className="max-w-md" hideCloseButton={isInstalling}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <span>새로운 업데이트가 있어요</span>
          </DialogTitle>
        </DialogHeader>

        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between p-3 rounded-lg bg-[#111114] border border-white/[0.07]">
            <div>
              <div className="text-[11px] text-zinc-500">현재 버전</div>
              <div className="text-[13px] font-medium text-zinc-300">
                v{updateInfo.currentVersion}
              </div>
            </div>
            <span className="text-zinc-600 text-xs">→</span>
            <div className="text-right">
              <div className="text-[11px] text-amber-300/80">최신 버전</div>
              <div className="text-[14px] font-semibold text-amber-200">
                v{updateInfo.latestVersion}
              </div>
            </div>
          </div>

          {updateInfo.releaseNotes && (
            <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.06] max-h-44 overflow-y-auto">
              <div className="text-[11px] font-medium text-zinc-400 mb-1.5">
                새로 달라진 점
              </div>
              <div className="text-[12px] text-zinc-300 whitespace-pre-wrap leading-relaxed">
                {updateInfo.releaseNotes}
              </div>
            </div>
          )}

          {isInstalling && progress && (
            <div className="space-y-2 p-3 rounded-lg bg-[#111114] border border-amber-400/25">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-amber-200 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{progress.detail}</span>
                </span>
                <span className="text-zinc-400">
                  {progress.totalBytes > 0
                    ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}`
                    : `${progress.percent}%`}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-all duration-200"
                  style={{ width: `${Math.max(progress.percent, 5)}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-[12px] text-rose-200">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          {!isInstalling && (
            <Button variant="ghost" onClick={onClose}>
              나중에
            </Button>
          )}
          {updateInfo.assetDownloadUrl && updateInfo.assetName ? (
            <Button disabled={isInstalling} onClick={() => void onInstall()}>
              {isInstalling ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>업데이트 준비 중...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    지금 업데이트
                    {updateInfo.assetSize > 0
                      ? ` (${formatBytes(updateInfo.assetSize)})`
                      : ""}
                  </span>
                </>
              )}
            </Button>
          ) : (
            updateInfo.releaseUrl && (
              <Button onClick={() => void onOpenReleasePage(updateInfo.releaseUrl)}>
                <ExternalLink className="w-3.5 h-3.5" />
                <span>새 버전 확인하기</span>
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
