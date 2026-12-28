import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  FolderOpen,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
} from "lucide-react";
import { api } from "@/api";
import type {
  AppSettings,
  GoogleDriveDetectedFolder,
  GoogleDriveSyncResult,
} from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

interface GoogleDriveSyncCardProps {
  settings: AppSettings | null;
  enabled: boolean;
  mode: "folder" | "oauth";
  folder: string;
  intervalMins: number;
  clientId: string;
  clientSecret: string;
  accountEmail: string;
  lastSyncedAt: string;
  onChangeEnabled: (v: boolean) => void;
  onChangeMode: (v: "folder" | "oauth") => void;
  onChangeFolder: (v: string) => void;
  onChangeIntervalMins: (v: number) => void;
  onChangeClientId: (v: string) => void;
  onChangeClientSecret: (v: string) => void;
  onReloadSettings: (next: AppSettings) => void;
  onDataRestored?: () => Promise<void>;
  onSaveBeforeSync: () => Promise<void>;
}

const INTERVAL_OPTIONS = [1, 5, 15, 30];

export const GoogleDriveSyncCard: React.FC<GoogleDriveSyncCardProps> = ({
  settings,
  enabled,
  mode,
  folder,
  intervalMins,
  clientId,
  clientSecret,
  accountEmail,
  lastSyncedAt,
  onChangeEnabled,
  onChangeMode,
  onChangeFolder,
  onChangeIntervalMins,
  onChangeClientId,
  onChangeClientSecret,
  onReloadSettings,
  onDataRestored,
  onSaveBeforeSync,
}) => {
  const [detectedFolders, setDetectedFolders] = useState<GoogleDriveDetectedFolder[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [showOauthGuide, setShowOauthGuide] = useState(false);

  useEffect(() => {
    void api
      .detectGdriveFolders()
      .then(setDetectedFolders)
      .catch(() => {});
  }, []);

  const isOauthConnected = Boolean(
    settings?.gdriveOauthRefreshToken?.trim() || accountEmail.trim()
  );

  const handleSync = async (direction: "auto" | "push" | "pull") => {
    if (syncing) return;
    setSyncing(true);
    setNote(null);
    try {
      await onSaveBeforeSync();
      const res: GoogleDriveSyncResult = await api.syncGdriveNow(direction);
      setNote({ kind: "ok", text: res.detail });
      const fresh = await api.getSettings();
      onReloadSettings(fresh);
      if (res.reloaded && onDataRestored) {
        await onDataRestored();
      }
    } catch (e) {
      setNote({
        kind: "err",
        text: typeof e === "string" ? e : "Google Drive 동기화에 실패했어요.",
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleOauthLogin = async () => {
    if (loggingIn) return;
    setLoggingIn(true);
    setNote(null);
    try {
      const res = await api.startGdriveOauthLogin(clientId, clientSecret);
      setNote({ kind: "ok", text: res.message });
      const fresh = await api.getSettings();
      onReloadSettings(fresh);
    } catch (e) {
      setNote({
        kind: "err",
        text: typeof e === "string" ? e : "Google 계정 로그인에 실패했어요.",
      });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleDisconnect = async () => {
    setNote(null);
    try {
      const fresh = await api.disconnectGdriveOauth();
      onReloadSettings(fresh);
      setNote({ kind: "ok", text: "Google Drive 계정 연결을 해제했어요." });
    } catch (e) {
      setNote({
        kind: "err",
        text: typeof e === "string" ? e : "연결 해제에 실패했어요.",
      });
    }
  };

  const formattedLastSync = lastSyncedAt
    ? (() => {
        try {
          return new Date(lastSyncedAt).toLocaleString("ko-KR");
        } catch {
          return lastSyncedAt;
        }
      })()
    : "아직 동기화 기록 없음";

  return (
    <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-zinc-100">
            <Cloud className="w-4 h-4 text-sky-300 shrink-0" />
            <span>Google Drive 자동 동기화</span>
            <Badge variant={enabled ? "emerald" : "secondary"}>
              {syncing ? "동기화 중..." : enabled ? "자동 ON" : "꺼짐"}
            </Badge>
          </div>
          <div className="text-[11px] text-zinc-400 mt-0.5">
            책·대화·이미지·설정을 Google Drive와 자동으로 맞춰 여러 PC에서도 이어서 쓸 수 있어요.
          </div>
        </div>
        <Switch checked={enabled} onCheckedChange={onChangeEnabled} />
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChangeMode("folder")}
          className={cn(
            "px-3 py-2 rounded-lg border text-left transition cursor-pointer",
            mode === "folder"
              ? "bg-sky-500/15 border-sky-400/45 text-sky-100"
              : "bg-[#17171B] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
          )}
        >
          <div className="text-[11.5px] font-semibold">① Google Drive 폴더 연동 (추천)</div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            인증 만료 없음 · 바뀐 이미지·DB만 초고속 증분 동기화
          </div>
        </button>
        <button
          type="button"
          onClick={() => onChangeMode("oauth")}
          className={cn(
            "px-3 py-2 rounded-lg border text-left transition cursor-pointer",
            mode === "oauth"
              ? "bg-sky-500/15 border-sky-400/45 text-sky-100"
              : "bg-[#17171B] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
          )}
        >
          <div className="text-[11.5px] font-semibold">② Google 계정 직접 로그인 (API)</div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            데스크톱 앱 없이 브라우저 OAuth 로그인으로 직접 동기화
          </div>
        </button>
      </div>

      {mode === "folder" ? (
        <div className="space-y-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06]">
          <div className="flex items-center gap-2">
            <Input
              value={folder}
              onChange={(e) => onChangeFolder(e.target.value)}
              placeholder="예: G:\내 드라이브\StoryChat_Sync"
              className="bg-[#111114] text-[11.5px] flex-1"
            />
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={async () => {
                const picked = await api.pickGdriveSyncFolder().catch(() => null);
                if (picked) onChangeFolder(picked);
              }}
              className="h-8 px-2.5 shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
              <span>폴더 선택</span>
            </Button>
          </div>

          {detectedFolders.length > 0 ? (
            <div className="space-y-1">
              <div className="text-[10.5px] text-zinc-500">자동 감지된 클라우드 드라이브</div>
              <div className="flex flex-wrap gap-1.5">
                {detectedFolders.map((d) => (
                  <button
                    key={d.path}
                    type="button"
                    onClick={() => {
                      onChangeFolder(d.path);
                      onChangeEnabled(true);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md border text-[10.5px] transition cursor-pointer",
                      folder === d.path
                        ? "bg-amber-400/20 border-amber-400/50 text-amber-100"
                        : "bg-[#111114] border-white/[0.08] text-zinc-300 hover:border-white/20"
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-[10.5px] text-zinc-500 leading-relaxed">
              Google Drive 데스크톱 앱이 실행 중이 아니라면 실행 후 <b>폴더 선택</b>으로 <code>G:\내 드라이브</code>를 지정하거나, 위 <b>② Google 계정 직접 로그인</b>을 이용해 주세요.
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06]">
          {isOauthConnected && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30">
              <div className="flex items-center gap-1.5 text-[11.5px] text-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>연결된 계정: {accountEmail || "Google Drive 연결됨"}</span>
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => void handleDisconnect()}
                className="h-6.5 px-2 text-rose-300 hover:text-rose-200"
              >
                <LogOut className="w-3 h-3" />
                <span>연결 해제</span>
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[10.5px] text-zinc-400 mb-1">
                Google OAuth Client ID (데스크톱 앱)
              </label>
              <Input
                value={clientId}
                onChange={(e) => onChangeClientId(e.target.value)}
                placeholder="xxxx.apps.googleusercontent.com"
                className="bg-[#111114] text-[11.5px]"
              />
            </div>
            <div>
              <label className="block text-[10.5px] text-zinc-400 mb-1">
                Client Secret (선택/권장)
              </label>
              <Input
                type="password"
                value={clientSecret}
                onChange={(e) => onChangeClientSecret(e.target.value)}
                placeholder="GOCSPX-..."
                className="bg-[#111114] text-[11.5px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowOauthGuide((v) => !v)}
              className="text-[10.5px] text-sky-300 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <KeyRound className="w-3 h-3" />
              <span>{showOauthGuide ? "발급 안내 접기" : "Client ID 1분 발급 방법 보기"}</span>
            </button>
            <Button
              type="button"
              size="xs"
              variant="amber"
              disabled={!clientId.trim() || loggingIn}
              onClick={() => void handleOauthLogin()}
              className="h-7.5 px-3"
            >
              {loggingIn ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogIn className="w-3.5 h-3.5" />
              )}
              <span>{loggingIn ? "브라우저 로그인 대기 중..." : "Google 계정으로 로그인"}</span>
            </Button>
          </div>

          {showOauthGuide && (
            <div className="text-[10.5px] text-zinc-400 bg-[#111114] border border-white/[0.06] rounded-lg p-2.5 space-y-1 leading-relaxed">
              <div>1. Google Cloud Console → <b>API 및 서비스 → 라이브러리</b>에서 <b>Google Drive API</b> 사용 설정</div>
              <div>2. <b>사용자 인증 정보 → OAuth 클라이언트 ID 만들기 → 데스크톱 앱</b> 선택</div>
              <div>3. 발급된 Client ID와 Client Secret을 위 칸에 넣고 <b>Google 계정으로 로그인</b> 클릭</div>
            </div>
          )}
        </div>
      )}

      {/* Interval & Manual Sync Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
          <span>자동 주기:</span>
          {INTERVAL_OPTIONS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeIntervalMins(m)}
              className={cn(
                "px-2 py-0.5 rounded border text-[10.5px] transition cursor-pointer",
                intervalMins === m
                  ? "bg-white/[0.12] border-white/25 text-zinc-100 font-medium"
                  : "bg-[#17171B] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
              )}
            >
              {m}분
            </button>
          ))}
        </div>
        <span className="text-[10.5px] text-zinc-500">최근: {formattedLastSync}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="amber"
          disabled={syncing}
          onClick={() => void handleSync("auto")}
          className="h-7.5 px-3"
        >
          {syncing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>지금 자동 동기화</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={syncing}
          onClick={() => void handleSync("push")}
          className="h-7.5 px-2.5"
        >
          <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
          <span>클라우드로 올리기</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={syncing}
          onClick={() => void handleSync("pull")}
          className="h-7.5 px-2.5"
        >
          <CloudDownload className="w-3.5 h-3.5 text-emerald-300" />
          <span>클라우드에서 불러오기</span>
        </Button>
      </div>

      {note && (
        <div
          className={cn(
            "text-[11px] px-3 py-2 rounded-lg border break-all",
            note.kind === "ok"
              ? "bg-emerald-950/35 border-emerald-500/30 text-emerald-200"
              : "bg-rose-950/40 border-rose-500/30 text-rose-200"
          )}
        >
          {note.text}
        </div>
      )}
    </div>
  );
};
