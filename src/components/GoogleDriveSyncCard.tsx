import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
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
  GoogleDriveRemoteFolder,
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
  remoteFolderId: string;
  remoteFolderName: string;
  intervalMins: number;
  clientId: string;
  clientSecret: string;
  accountEmail: string;
  lastSyncedAt: string;
  onChangeEnabled: (v: boolean) => void;
  onChangeMode: (v: "folder" | "oauth") => void;
  onChangeFolder: (v: string) => void;
  onChangeRemoteFolder: (id: string, name: string) => void;
  onChangeIntervalMins: (v: number) => void;
  onChangeClientId: (v: string) => void;
  onChangeClientSecret: (v: string) => void;
  onReloadSettings: (next: AppSettings) => void;
  onDataRestored?: () => Promise<void>;
  onSaveBeforeSync: () => Promise<void>;
}

const INTERVAL_OPTIONS = [1, 5, 15, 30];

interface BreadcrumbItem {
  id: string;
  name: string;
}

export const GoogleDriveSyncCard: React.FC<GoogleDriveSyncCardProps> = ({
  settings,
  enabled,
  mode,
  folder,
  remoteFolderId,
  remoteFolderName,
  intervalMins,
  clientId,
  clientSecret,
  accountEmail,
  lastSyncedAt,
  onChangeEnabled,
  onChangeMode,
  onChangeFolder,
  onChangeRemoteFolder,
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

  // Remote Google Drive folder browser state
  const [browserOpen, setBrowserOpen] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: "root", name: "내 드라이브" },
  ]);
  const [remoteFolders, setRemoteFolders] = useState<GoogleDriveRemoteFolder[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  useEffect(() => {
    void api
      .detectGdriveFolders()
      .then(setDetectedFolders)
      .catch(() => {});
  }, []);

  const isOauthConnected = Boolean(
    settings?.gdriveOauthRefreshToken?.trim() || accountEmail.trim()
  );

  const currentParent = breadcrumbs[breadcrumbs.length - 1] ?? {
    id: "root",
    name: "내 드라이브",
  };

  const loadRemoteFolders = async (parentId: string) => {
    setLoadingFolders(true);
    setNote(null);
    try {
      const list = await api.listGdriveFolders(parentId === "root" ? null : parentId);
      setRemoteFolders(list);
    } catch (e) {
      setNote({
        kind: "err",
        text: typeof e === "string" ? e : "Google Drive 폴더 목록을 불러오지 못했어요.",
      });
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleOpenFolderBrowser = async () => {
    const nextOpen = !browserOpen;
    setBrowserOpen(nextOpen);
    if (nextOpen) {
      const rootTrail = [{ id: "root", name: "내 드라이브" }];
      setBreadcrumbs(rootTrail);
      await loadRemoteFolders("root");
    }
  };

  const handleEnterFolder = async (target: GoogleDriveRemoteFolder) => {
    setBreadcrumbs((prev) => [...prev, { id: target.id, name: target.name }]);
    await loadRemoteFolders(target.id);
  };

  const handleJumpBreadcrumb = async (idx: number) => {
    const sliced = breadcrumbs.slice(0, idx + 1);
    setBreadcrumbs(sliced);
    const tail = sliced[sliced.length - 1];
    await loadRemoteFolders(tail.id);
  };

  const handlePickRemoteFolder = (id: string, displayPath: string) => {
    onChangeRemoteFolder(id, displayPath);
    setBrowserOpen(false);
    setNote({
      kind: "ok",
      text: `업로드 폴더를 「${displayPath}」로 지정했어요. 저장하거나 '지금 이미지 올리기'를 눌러주세요.`,
    });
  };

  const handleCreateRemoteFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || creatingFolder) return;
    setCreatingFolder(true);
    setNote(null);
    try {
      const created = await api.createGdriveFolder(
        trimmed,
        currentParent.id === "root" ? null : currentParent.id
      );
      setNewFolderName("");
      const displayPath = [...breadcrumbs.map((b) => b.name), created.name].join(" / ");
      onChangeRemoteFolder(created.id, displayPath);
      setRemoteFolders((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      setBrowserOpen(false);
      setNote({
        kind: "ok",
        text: `새 폴더 「${displayPath}」를 만들고 업로드 폴더로 선택했어요!`,
      });
    } catch (e) {
      setNote({
        kind: "err",
        text: typeof e === "string" ? e : "새 폴더 만들기에 실패했어요.",
      });
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSync = async (direction: "auto" | "push" | "pull") => {
    if (syncing) return;
    setSyncing(true);
    setNote(null);
    try {
      await onSaveBeforeSync();
      const res: GoogleDriveSyncResult =
        mode === "oauth" && direction !== "pull"
          ? await api.uploadImagesToGdrive(null)
          : await api.syncGdriveNow(direction);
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
    setBrowserOpen(false);
    try {
      const fresh = await api.disconnectGdriveOauth();
      onReloadSettings(fresh);
      onChangeRemoteFolder("", "");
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
    : "아직 업로드 기록 없음";

  const showDriveApiShortcut =
    note?.kind === "err" &&
    (note.text.includes("Google Drive API") || note.text.includes("403"));

  return (
    <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-zinc-100">
            <Cloud className="w-4 h-4 text-sky-300 shrink-0" />
            <span>Google Drive 이미지 업로드 · 자동 동기화</span>
            <Badge variant={enabled ? "emerald" : "secondary"}>
              {syncing ? "업로드 중..." : enabled ? "자동 ON" : "꺼짐"}
            </Badge>
          </div>
          <div className="text-[11px] text-zinc-400 mt-0.5">
            생성된 이미지를 ZIP이 아닌 <b>실제 사진 파일(PNG/JPG)</b> 그대로 내 Google Drive 폴더에 자동·수동 업로드해요.
          </div>
        </div>
        <Switch checked={enabled} onCheckedChange={onChangeEnabled} />
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-1.5">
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
          <div className="text-[11.5px] font-semibold">① Google 계정 직접 로그인 (추천)</div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            내 드라이브 폴더 직접 선택/생성 · PNG/JPG 바로 업로드
          </div>
        </button>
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
          <div className="text-[11.5px] font-semibold">② PC 로컬 Drive 폴더 연동</div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            Google Drive 데스크톱(G:\내 드라이브)에 DB+이미지 동기화
          </div>
        </button>
      </div>

      {mode === "oauth" ? (
        <div className="space-y-3 p-3 rounded-lg bg-[#16161A] border border-white/[0.06]">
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

          {/* Remote Google Drive Folder Picker (visible when connected) */}
          {isOauthConnected && (
            <div className="space-y-2 p-2.5 rounded-lg bg-[#111114] border border-white/[0.07]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10.5px] text-zinc-400">이미지 업로드 대상 Google Drive 폴더</div>
                  <div className="text-[12px] font-medium text-amber-200 truncate mt-0.5">
                    {remoteFolderName || "내 드라이브 / StoryChat_Images (기본 자동 생성)"}
                  </div>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => void handleOpenFolderBrowser()}
                  className="h-7.5 px-2.5 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                  <span>{browserOpen ? "폴더 브라우저 닫기" : "드라이브 폴더 선택/만들기"}</span>
                </Button>
              </div>

              {browserOpen && (
                <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                  {/* Breadcrumbs */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-zinc-300">
                      {breadcrumbs.map((b, idx) => (
                        <React.Fragment key={`${b.id}-${idx}`}>
                          {idx > 0 && <ChevronRight className="w-3 h-3 text-zinc-500" />}
                          <button
                            type="button"
                            onClick={() => void handleJumpBreadcrumb(idx)}
                            className={cn(
                              "px-1.5 py-0.5 rounded hover:bg-white/[0.08] transition cursor-pointer",
                              idx === breadcrumbs.length - 1
                                ? "text-amber-200 font-medium"
                                : "text-zinc-400"
                            )}
                          >
                            {b.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                    {currentParent.id !== "root" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="amber"
                        onClick={() =>
                          handlePickRemoteFolder(
                            currentParent.id,
                            breadcrumbs.map((b) => b.name).join(" / ")
                          )
                        }
                        className="h-6.5 px-2.5"
                      >
                        <Check className="w-3 h-3" />
                        <span>현재 폴더로 지정</span>
                      </Button>
                    )}
                  </div>

                  {/* Folder list */}
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-white/[0.06] bg-[#16161A] divide-y divide-white/[0.04]">
                    {loadingFolders ? (
                      <div className="flex items-center justify-center gap-2 py-5 text-[11px] text-zinc-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                        <span>Google Drive 폴더 불러오는 중...</span>
                      </div>
                    ) : remoteFolders.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-zinc-500">
                        하위 폴더가 없어요. 아래에서 새 폴더를 만들거나 현재 폴더를 선택하세요.
                      </div>
                    ) : (
                      remoteFolders.map((f) => {
                        const isSelected = remoteFolderId === f.id;
                        const fullPath = [...breadcrumbs.map((b) => b.name), f.name].join(" / ");
                        return (
                          <div
                            key={f.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-white/[0.04]"
                          >
                            <button
                              type="button"
                              onClick={() => void handleEnterFolder(f)}
                              className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                              title="클릭하여 하위 폴더 열기"
                            >
                              <Folder className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                              <span className="text-[11.5px] text-zinc-200 truncate">
                                {f.name}
                              </span>
                            </button>
                            <Button
                              type="button"
                              size="xs"
                              variant={isSelected ? "amber" : "secondary"}
                              onClick={() => handlePickRemoteFolder(f.id, fullPath)}
                              className="h-6 px-2 shrink-0 text-[10.5px]"
                            >
                              {isSelected ? "선택됨" : "이 폴더 선택"}
                            </Button>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Create new folder inside current directory */}
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleCreateRemoteFolder();
                        }
                      }}
                      placeholder={`「${currentParent.name}」 안에 새 폴더 이름 입력`}
                      className="bg-[#16161A] text-[11px] h-7.5 flex-1"
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={!newFolderName.trim() || creatingFolder}
                      onClick={() => void handleCreateRemoteFolder()}
                      className="h-7.5 px-2.5 shrink-0"
                    >
                      {creatingFolder ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FolderPlus className="w-3.5 h-3.5 text-emerald-300" />
                      )}
                      <span>새 폴더 만들기</span>
                    </Button>
                  </div>
                </div>
              )}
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
              <span>{showOauthGuide ? "발급 안내 접기" : "Client ID · Drive API 설정 1분 안내"}</span>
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
              <span>
                {loggingIn
                  ? "브라우저 로그인 대기 중..."
                  : isOauthConnected
                    ? "다시 로그인 (권한 갱신)"
                    : "Google 계정으로 로그인"}
              </span>
            </Button>
          </div>

          {showOauthGuide && (
            <div className="text-[10.5px] text-zinc-400 bg-[#111114] border border-white/[0.06] rounded-lg p-2.5 space-y-1 leading-relaxed">
              <div>
                1. Google Cloud Console → <b>API 및 서비스 → 라이브러리</b>에서{" "}
                <b>Google Drive API</b>를 반드시 <b>[사용]</b>으로 켜주세요.
              </div>
              <div>
                2. <b>사용자 인증 정보 → OAuth 클라이언트 ID 만들기 → 데스크톱 앱</b> 선택
              </div>
              <div>
                3. Client ID / Client Secret 입력 후 <b>Google 계정으로 로그인</b> → 동의 화면의{" "}
                <b>Google Drive 권한 체크박스</b>를 체크해 주세요.
              </div>
            </div>
          )}
        </div>
      ) : (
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
              Google Drive 데스크톱 앱이 없다면 위 <b>① Google 계정 직접 로그인</b>에서 드라이브 폴더를 바로 선택해 이미지를 올릴 수 있어요.
            </div>
          )}
        </div>
      )}

      {/* Interval & Manual Upload Controls */}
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
        {mode === "oauth" ? (
          <Button
            type="button"
            size="xs"
            variant="amber"
            disabled={syncing || !isOauthConnected}
            onClick={() => void handleSync("push")}
            className="h-7.5 px-3"
          >
            {syncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5" />
            )}
            <span>지금 이미지 전체 올리기 (PNG/JPG)</span>
          </Button>
        ) : (
          <>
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
          </>
        )}
      </div>

      {note && (
        <div
          className={cn(
            "text-[11px] px-3 py-2 rounded-lg border space-y-2 break-words",
            note.kind === "ok"
              ? "bg-emerald-950/35 border-emerald-500/30 text-emerald-200"
              : "bg-rose-950/40 border-rose-500/30 text-rose-200"
          )}
        >
          <div>{note.text}</div>
          {showDriveApiShortcut && (
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() =>
                  void api.openExternalUrl(
                    "https://console.cloud.google.com/apis/library/drive.googleapis.com"
                  )
                }
                className="h-6.5 px-2.5 text-[10.5px]"
              >
                <ExternalLink className="w-3 h-3 text-sky-300" />
                <span>Google Drive API 사용 설정 열기</span>
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
