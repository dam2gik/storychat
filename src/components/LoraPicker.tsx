import React, { useCallback, useEffect, useState } from "react";
import { FolderOpen, Layers, RefreshCw } from "lucide-react";
import { api } from "@/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface LoraPickerProps {
  loraName: string;
  loraStrength: number;
  onChangeLora: (name: string) => void;
  onChangeStrength: (strength: number) => void;
  label?: string;
}

const NONE_VALUE = "__none__";

function cleanLoraDisplay(fileName: string): string {
  return fileName.replace(/\.(safetensors|ckpt)$/i, "");
}

export const LoraPicker: React.FC<LoraPickerProps> = ({
  loraName,
  loraStrength,
  onChangeLora,
  onChangeStrength,
  label = "보조 스타일 (LoRA)",
}) => {
  const [loras, setLoras] = useState<string[]>([]);
  const [lorasDir, setLorasDir] = useState("");
  const [loading, setLoading] = useState(false);

  const refreshLoras = useCallback(async () => {
    setLoading(true);
    try {
      const st = await api.getLocalArtEngineStatus();
      setLoras(st.installedLoras || []);
      setLorasDir(st.lorasDir || "");
    } catch {
      // ignore silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLoras();
    let unlisten: (() => void) | undefined;
    void api
      .onLocalArtEngineStatus((st) => {
        setLoras(st.installedLoras || []);
        setLorasDir(st.lorasDir || "");
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [refreshLoras]);

  const handleOpenFolder = async () => {
    if (!lorasDir) return;
    try {
      await api.openInExplorer(lorasDir);
    } catch {
      // ignore
    }
  };

  const selectValue = loraName.trim() ? loraName : NONE_VALUE;
  const hasSelected = Boolean(loraName.trim());

  return (
    <div className="p-3 rounded-xl bg-[#16161B] border border-white/[0.07] space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-300">
          <Layers className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span>{label}</span>
          {loras.length > 0 && (
            <Badge variant="secondary" className="text-[10px]">
              {loras.length}개
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1">
          {lorasDir && (
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => void handleOpenFolder()}
              title="LoRA 폴더 열기"
            >
              <FolderOpen className="w-3 h-3" />
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={loading}
            onClick={() => void refreshLoras()}
            title="LoRA 목록 새로고침"
          >
            <RefreshCw className={cn("w-3 h-3", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <Select
        value={selectValue}
        onValueChange={(val) => onChangeLora(val === NONE_VALUE ? "" : val)}
      >
        <SelectTrigger>
          <SelectValue placeholder="사용 안 함" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE_VALUE}>사용 안 함</SelectItem>
          {loras.map((f) => (
            <SelectItem key={f} value={f}>
              {cleanLoraDisplay(f)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {hasSelected ? (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">스타일 적용 강도</span>
            <Badge variant="amber" className="tabular-nums">
              {loraStrength.toFixed(2)}
            </Badge>
          </div>
          <Slider
            min={0.1}
            max={1.4}
            step={0.05}
            value={[loraStrength]}
            onValueChange={([v]) => onChangeStrength(v)}
          />
          <p className="text-[10px] text-zinc-500 leading-snug">
            선택한 본체 화풍과 같은 기반(SDXL · Illustrious) LoRA만 적용돼요.
          </p>
        </div>
      ) : (
        <p className="text-[10px] text-zinc-500 leading-snug">
          {loras.length > 0
            ? "원하는 보조 스타일(LoRA)을 고르면 본체 화풍에 함께 적용돼요."
            : "폴더 아이콘을 눌러 SDXL · Illustrious용 LoRA 파일을 넣은 뒤 새로고침하세요."}
        </p>
      )}
    </div>
  );
};
