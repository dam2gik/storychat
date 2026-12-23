import React, { useEffect, useState } from "react";
import { BookMarked, Pin, Plus, Trash2 } from "lucide-react";
import { api } from "@/api";
import type { LorebookEntry } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

interface LorebookAccordionProps {
  bookId: string;
}

export const LorebookAccordion: React.FC<LorebookAccordionProps> = ({ bookId }) => {
  const [entries, setEntries] = useState<LorebookEntry[]>([]);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [keywords, setKeywords] = useState("");
  const [content, setContent] = useState("");
  const [alwaysActive, setAlwaysActive] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const list = await api.listLorebookEntries(bookId);
      setEntries(list);
    } catch {
      setEntries([]);
    }
  };

  useEffect(() => {
    setAdding(false);
    setEditingId(null);
    void load();
  }, [bookId]);

  const startNew = () => {
    setEditingId(null);
    setTitle("");
    setKeywords("");
    setContent("");
    setAlwaysActive(false);
    setAdding(true);
  };

  const startEdit = (e: LorebookEntry) => {
    setEditingId(e.id);
    setTitle(e.title);
    setKeywords(e.keywords);
    setContent(e.content);
    setAlwaysActive(e.alwaysActive);
    setAdding(true);
  };

  const handleSave = async () => {
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    try {
      await api.upsertLorebookEntry({
        id: editingId,
        bookId,
        title: title.trim(),
        keywords: keywords.trim(),
        content: content.trim(),
        alwaysActive,
        enabled: true,
      });
      setAdding(false);
      setEditingId(null);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (entry: LorebookEntry) => {
    try {
      await api.upsertLorebookEntry({
        id: entry.id,
        bookId,
        title: entry.title,
        keywords: entry.keywords,
        content: entry.content,
        alwaysActive: entry.alwaysActive,
        enabled: !entry.enabled,
        priority: entry.priority,
      });
      await load();
    } catch {}
  };

  const handleDelete = async (entryId: string) => {
    try {
      await api.deleteLorebookEntry(entryId);
      await load();
    } catch {}
  };

  const enabledCount = entries.filter((e) => e.enabled).length;

  return (
    <AccordionItem value="lorebook">
      <AccordionTrigger>
        <BookMarked className="w-3.5 h-3.5 text-violet-300 shrink-0" />
        <span>로어북 (자동 기억)</span>
        {enabledCount > 0 && (
          <Badge variant="secondary" className="ml-auto mr-1 text-[9.5px]">
            {enabledCount}개
          </Badge>
        )}
      </AccordionTrigger>
      <AccordionContent>
        <div className="pt-2 space-y-2">
          <p className="text-[10.5px] text-zinc-500 leading-relaxed">
            대화 중 키워드가 언급될 때만 관련 세계관·비밀·소품 설정을 AI에게 자동으로 주입해요.
          </p>

          {entries.length > 0 && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className={cn(
                    "p-2 rounded-lg border transition space-y-1",
                    entry.enabled
                      ? "bg-[#17171B] border-white/[0.08]"
                      : "bg-[#131316] border-white/[0.04] opacity-55"
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(entry)}
                      className="min-w-0 flex-1 text-left flex items-center gap-1 cursor-pointer"
                    >
                      {entry.alwaysActive && (
                        <Pin className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                      )}
                      <span className="text-[11.5px] font-semibold text-zinc-100 truncate">
                        {entry.title}
                      </span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <Switch
                        checked={entry.enabled}
                        onCheckedChange={() => void handleToggleEnabled(entry)}
                      />
                      <button
                        type="button"
                        onClick={() => void handleDelete(entry.id)}
                        title="항목 삭제"
                        className="p-1 text-zinc-500 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {entry.keywords && !entry.alwaysActive && (
                    <div className="text-[10px] text-violet-300/90 truncate">
                      키워드: {entry.keywords}
                    </div>
                  )}
                  <div className="text-[10.5px] text-zinc-400 line-clamp-2">
                    {entry.content}
                  </div>
                </div>
              ))}
            </div>
          )}

          {adding ? (
            <div className="p-2.5 rounded-lg bg-[#16161B] border border-violet-500/30 space-y-2">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="설정 제목 (예: 지하실 은빛 열쇠)"
                className="h-7.5 text-[11.5px]"
              />
              <Input
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                disabled={alwaysActive}
                placeholder="트리거 키워드 (쉼표 구분: 열쇠, 지하실, 금고)"
                className="h-7.5 text-[11.5px]"
              />
              <Textarea
                rows={3}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="키워드가 나오면 AI가 기억해야 할 구체적인 설정을 적어주세요."
                className="text-[11.5px]"
              />
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[10.5px] text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alwaysActive}
                    onChange={(e) => setAlwaysActive(e.target.checked)}
                    className="accent-amber-400"
                  />
                  <span>항상 기억 (키워드 무관)</span>
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setAdding(false);
                      setEditingId(null);
                    }}
                    className="h-6.5 px-2 text-[10.5px]"
                  >
                    취소
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="amber"
                    disabled={saving || !title.trim() || !content.trim()}
                    onClick={() => void handleSave()}
                    className="h-6.5 px-2.5 text-[10.5px]"
                  >
                    {saving ? "저장..." : editingId ? "수정" : "추가"}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={startNew}
              className="w-full h-7 text-[11px]"
            >
              <Plus className="w-3 h-3" />
              <span>로어북 설정 추가</span>
            </Button>
          )}
        </div>
      </AccordionContent>
    </AccordionItem>
  );
};
