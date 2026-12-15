import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderOpen,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { AgyStatus, AppSettings, ComfyUiStatus, SaveSettingsInput } from "../types";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings | null;
  agyStatus: AgyStatus | null;
  onClose: () => void;
  onSave: (input: SaveSettingsInput) => Promise<void>;
  onRecheckAgy: () => Promise<void>;
  onOpenDataDir: (dir: string) => Promise<void>;
}

const SIZE_PRESETS = [
  { label: "세로 768×1024 (6GB 추천)", w: 768, h: 1024 },
  { label: "세로 832×1216", w: 832, h: 1216 },
  { label: "정사각형 1024×1024", w: 1024, h: 1024 },
  { label: "가로 1152×768", w: 1152, h: 768 },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  agyStatus,
  onClose,
  onSave,
  onRecheckAgy,
  onOpenDataDir,
}) => {
  const [agyPath, setAgyPath] = useState("agy");
  const [defaultModel, setDefaultModel] = useState("");
  const [defaultEffort, setDefaultEffort] = useState("medium");

  const [imageProvider, setImageProvider] = useState<"agy" | "comfyui">("agy");
  const [comfyuiUrl, setComfyuiUrl] = useState("http://127.0.0.1:8188");
  const [comfyuiCheckpoint, setComfyuiCheckpoint] = useState("");
  const [comfyuiWidth, setComfyuiWidth] = useState(768);
  const [comfyuiHeight, setComfyuiHeight] = useState(1024);
  const [comfyuiSteps, setComfyuiSteps] = useState(24);
  const [comfyuiCfg, setComfyuiCfg] = useState(6.5);
  const [comfyuiNegativePrompt, setComfyuiNegativePrompt] = useState(
    "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
  );

  const [comfyStatus, setComfyStatus] = useState<ComfyUiStatus | null>(null);
  const [checkingComfy, setCheckingComfy] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (open && settings) {
      setAgyPath(settings.agyPath);
      setDefaultModel(settings.defaultModel);
      setDefaultEffort(settings.defaultEffort || "medium");
      setImageProvider(settings.imageProvider === "comfyui" ? "comfyui" : "agy");
      setComfyuiUrl(settings.comfyuiUrl || "http://127.0.0.1:8188");
      setComfyuiCheckpoint(settings.comfyuiCheckpoint || "");
      setComfyuiWidth(settings.comfyuiWidth || 768);
      setComfyuiHeight(settings.comfyuiHeight || 1024);
      setComfyuiSteps(settings.comfyuiSteps || 24);
      setComfyuiCfg(settings.comfyuiCfg || 6.5);
      setComfyuiNegativePrompt(
        settings.comfyuiNegativePrompt ||
          "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
      );
      setComfyStatus(null);
    }
  }, [open, settings]);

  if (!open) return null;

  const handleCheckComfy = async () => {
    setCheckingComfy(true);
    try {
      const res = await api.checkComfyUiStatus(comfyuiUrl);
      setComfyStatus(res);
      if (res.available && res.checkpoints.length > 0 && !comfyuiCheckpoint.trim()) {
        setComfyuiCheckpoint(res.checkpoints[0]);
      }
    } catch {
      setComfyStatus({
        available: false,
        url: comfyuiUrl,
        message: "ComfyUI 서버 연결 확인 중 오류가 발생했어요.",
        checkpoints: [],
      });
    } finally {
      setCheckingComfy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        agyPath,
        defaultModel,
        defaultEffort,
        imageProvider,
        comfyuiUrl,
        comfyuiCheckpoint,
        comfyuiWidth,
        comfyuiHeight,
        comfyuiSteps,
        comfyuiCfg,
        comfyuiNegativePrompt,
      });
      await onRecheckAgy();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRecheckAgy();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg max-h-[88vh] bg-[#161619] border border-white/[0.09] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-zinc-300" />
            <h2 className="text-[14px] font-semibold text-zinc-100">환경 설정</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* AI Writer Connection */}
          <div
            className={`p-3 rounded-lg border flex items-center justify-between gap-3 ${
              agyStatus?.available
                ? "bg-emerald-950/30 border-emerald-500/25"
                : "bg-rose-950/30 border-rose-500/25"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {agyStatus?.available ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-zinc-100">
                  {agyStatus?.available ? "AI 작가 연결됨" : "AI 연결 확인 필요"}
                </div>
                <div className="text-[11px] text-zinc-400 truncate">
                  {agyStatus?.message || "연결 상태를 확인하는 중..."}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCheck}
              disabled={checking}
              className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200 flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${checking ? "animate-spin" : ""}`} />
              <span>다시 확인</span>
            </button>
          </div>

          {/* Image Generation Engine Selector */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-2">
              삽화 생성 방식
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setImageProvider("agy")}
                className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                  imageProvider === "agy"
                    ? "bg-white/[0.1] border-white/[0.28] text-white"
                    : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <div className="text-[12.5px] font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  <span>기본 AI 삽화</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-1">
                  설치 없이 바로 고화질 삽화 생성
                </div>
              </button>

              <button
                type="button"
                onClick={() => setImageProvider("comfyui")}
                className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                  imageProvider === "comfyui"
                    ? "bg-white/[0.1] border-white/[0.28] text-white"
                    : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <div className="text-[12.5px] font-semibold flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-sky-300" />
                  <span>로컬 ComfyUI</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-1">
                  내 PC 그래픽카드 & 커스텀 모델 사용
                </div>
              </button>
            </div>

            {/* ComfyUI Configuration Panel */}
            {imageProvider === "comfyui" && (
              <div className="mt-3 p-3.5 rounded-lg bg-[#111114] border border-white/[0.08] space-y-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    로컬 ComfyUI 주소
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={comfyuiUrl}
                      onChange={(e) => setComfyuiUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8188"
                      className="flex-1 h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[12px] text-zinc-100 focus:outline-none focus:border-zinc-400"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCheckComfy()}
                      disabled={checkingComfy}
                      className="h-8 px-3 rounded-md bg-white/[0.09] hover:bg-white/[0.15] text-[11px] font-medium text-zinc-100 flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${checkingComfy ? "animate-spin" : ""}`}
                      />
                      <span>연결 · 모델 불러오기</span>
                    </button>
                  </div>

                  {comfyStatus && (
                    <div
                      className={`mt-2 px-2.5 py-1.5 rounded-md text-[11px] flex items-center gap-1.5 ${
                        comfyStatus.available
                          ? "bg-emerald-950/40 text-emerald-300 border border-emerald-500/25"
                          : "bg-rose-950/40 text-rose-300 border border-rose-500/25"
                      }`}
                    >
                      {comfyStatus.available ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{comfyStatus.message}</span>
                    </div>
                  )}
                </div>

                {/* Checkpoint Selector */}
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    사용할 체크포인트 모델 (.safetensors)
                  </label>
                  {comfyStatus && comfyStatus.checkpoints.length > 0 ? (
                    <select
                      value={comfyuiCheckpoint}
                      onChange={(e) => setComfyuiCheckpoint(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[12px] text-zinc-100 focus:outline-none focus:border-zinc-400"
                    >
                      {comfyStatus.checkpoints.map((ckpt) => (
                        <option key={ckpt} value={ckpt}>
                          {ckpt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={comfyuiCheckpoint}
                      onChange={(e) => setComfyuiCheckpoint(e.target.value)}
                      placeholder="비워두면 설치된 첫 번째 모델을 자동 선택해요"
                      className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
                    />
                  )}
                </div>

                {/* Resolution Presets */}
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    삽화 해상도 ({comfyuiWidth} × {comfyuiHeight})
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SIZE_PRESETS.map((sz) => {
                      const active = comfyuiWidth === sz.w && comfyuiHeight === sz.h;
                      return (
                        <button
                          key={sz.label}
                          type="button"
                          onClick={() => {
                            setComfyuiWidth(sz.w);
                            setComfyuiHeight(sz.h);
                          }}
                          className={`px-2 py-1 rounded-md text-[10.5px] border transition cursor-pointer ${
                            active
                              ? "bg-white/[0.12] border-white/[0.28] text-white"
                              : "bg-[#18181C] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {sz.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Steps & CFG */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      생성 스텝 ({comfyuiSteps})
                    </label>
                    <input
                      type="number"
                      min={8}
                      max={60}
                      value={comfyuiSteps}
                      onChange={(e) => setComfyuiSteps(Number(e.target.value) || 24)}
                      className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[12px] text-zinc-100 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      프롬프트 충실도 CFG ({comfyuiCfg})
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={15}
                      value={comfyuiCfg}
                      onChange={(e) => setComfyuiCfg(Number(e.target.value) || 6.5)}
                      className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[12px] text-zinc-100 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Negative Prompt */}
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    제외할 요소 (네거티브 프롬프트)
                  </label>
                  <textarea
                    rows={2}
                    value={comfyuiNegativePrompt}
                    onChange={(e) => setComfyuiNegativePrompt(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#18181C] border border-white/[0.09] text-[11.5px] text-zinc-300 focus:outline-none resize-y"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Writing Depth */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
              글쓰기 깊이
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: "low", label: "빠른 전개", desc: "경쾌한 속도" },
                { id: "medium", label: "균형 잡힌 서사", desc: "추천 기본값" },
                { id: "high", label: "깊이 있는 묘사", desc: "풍부한 문장" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDefaultEffort(opt.id)}
                  className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                    defaultEffort === opt.id
                      ? "bg-white/[0.1] border-white/[0.25] text-white"
                      : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <div className="text-[12px] font-medium">{opt.label}</div>
                  <div className="text-[10px] text-zinc-500 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Local Storage Folder */}
          {settings?.dataDir && (
            <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.07] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-zinc-300">
                  내 책 & 삽화 저장 폴더
                </div>
                <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                  {settings.dataDir}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenDataDir(settings.dataDir)}
                className="px-2.5 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[11px] text-zinc-200 flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                <span>열기</span>
              </button>
            </div>
          )}

          {/* Collapsible Advanced Settings */}
          <div className="border-t border-white/[0.07] pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
            >
              {showAdvanced ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>고급 엔진 설정</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 p-3 rounded-lg bg-[#111114] border border-white/[0.06]">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    AI 엔진 실행 경로
                  </label>
                  <input
                    type="text"
                    value={agyPath}
                    onChange={(e) => setAgyPath(e.target.value)}
                    placeholder="기본값 (agy)"
                    className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-zinc-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    사용자 지정 AI 모델 (비우면 자동)
                  </label>
                  <input
                    type="text"
                    value={defaultModel}
                    onChange={(e) => setDefaultModel(e.target.value)}
                    placeholder="자동 선택"
                    className="w-full h-8 px-2.5 rounded-md bg-[#18181C] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-zinc-400"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
            >
              닫기
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-8 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[12px] cursor-pointer"
            >
              {saving ? "저장 중..." : "저장"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
