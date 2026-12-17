import { useEffect, useRef, useState } from "react";
import { toAssetUrl } from "../api";
import type { DetailRepair, LibraryImage } from "../types";
import { Button } from "./ui/button";

interface Props {
  image: LibraryImage;
  onClose: () => void;
  onApply: (image: LibraryImage, repair: DetailRepair) => Promise<void>;
}

export function RepairDialog({ image, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<DetailRepair["target"]>("hand");
  const [size, setSize] = useState(0.25);
  const [point, setPoint] = useState({ x: 0.5, y: 0.5 });
  const [aspect, setAspect] = useState(1);
  const width = size / Math.max(1, aspect);
  const height = size * Math.min(1, aspect);
  const x = Math.min(1 - width / 2, Math.max(width / 2, point.x));
  const y = Math.min(1 - height / 2, Math.max(height / 2, point.y));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  return (
    <dialog ref={dialog} onCancel={onClose} aria-label="장면 부분 보정"
      className="m-auto max-w-[90vw] rounded-2xl border border-white/15 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/75">
      <h2 className="font-semibold">장면 부분 보정</h2>
      <p className="my-2 text-sm text-zinc-400">그림에서 고칠 위치를 누르세요. 원본은 그대로 두고 새 그림으로 저장합니다.</p>
      <div className="relative mx-auto w-fit cursor-crosshair" onPointerDown={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        setPoint({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
      }}>
        <img src={toAssetUrl(image.filePath) || undefined} draggable={false} alt="보정할 원본"
          onLoad={e => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          className="block max-h-[53vh] max-w-[75vw] rounded" />
        <div className="absolute border-2 border-teal-300 bg-teal-200/10 shadow-md pointer-events-none"
          style={{ left: (x - width / 2) * 100 + "%", top: (y - height / 2) * 100 + "%",
            width: width * 100 + "%", height: height * 100 + "%" }} />
      </div>
      <div className="flex items-center gap-2 mt-4">
        {(["hand", "joint", "face"] as const).map((key, i) => (
          <Button key={key} size="sm" variant={target === key ? "default" : "ghost"}
            aria-pressed={target === key} onClick={() => setTarget(key)}>{["손", "관절", "얼굴"][i]}</Button>
        ))}
        <label className="flex items-center gap-2 ml-auto text-sm">범위
          <input type="range" min="12" max="50" value={Math.round(size * 100)}
            onChange={e => setSize(Number(e.target.value) / 100)} />
        </label>
      </div>
      <div className="mt-4 flex gap-2 justify-end">
        <Button variant="ghost" onClick={onClose}>취소</Button>
        <Button onClick={() => {
          onClose();
          void onApply(image, { imageId: image.id, target, size, x, y });
        }}>선택 영역 보정</Button>
      </div>
    </dialog>
  );
}
