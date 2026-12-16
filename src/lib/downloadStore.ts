import { useSyncExternalStore } from "react";

export interface BackgroundDownloadTask {
  id: string;
  kind: "model" | "art-engine" | "embedded-llm";
  modelId?: string;
  title: string;
  detail: string;
  percent: number | null;
  status: "running" | "done" | "error";
  updatedAt: number;
}

type Listener = () => void;

class DownloadStore {
  private tasks: Record<string, BackgroundDownloadTask> = {};
  private snapshot: BackgroundDownloadTask[] = [];
  private listeners = new Set<Listener>();
  private dismissTimers: Record<string, number> = {};

  private emit() {
    this.snapshot = Object.values(this.tasks).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const l of this.listeners) l();
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  upsert(task: Omit<BackgroundDownloadTask, "updatedAt">) {
    if (this.dismissTimers[task.id]) {
      window.clearTimeout(this.dismissTimers[task.id]);
      delete this.dismissTimers[task.id];
    }
    this.tasks[task.id] = { ...task, updatedAt: Date.now() };
    this.emit();

    if (task.status === "done") {
      this.dismissTimers[task.id] = window.setTimeout(() => {
        this.dismiss(task.id);
      }, 6000);
    }
  }

  dismiss(id: string) {
    if (this.dismissTimers[id]) {
      window.clearTimeout(this.dismissTimers[id]);
      delete this.dismissTimers[id];
    }
    if (this.tasks[id]) {
      delete this.tasks[id];
      this.emit();
    }
  }

  isRunning(id: string): boolean {
    return this.tasks[id]?.status === "running";
  }

  getRunningModelId(): string | null {
    for (const t of Object.values(this.tasks)) {
      if (t.kind === "model" && t.status === "running" && t.modelId) {
        return t.modelId;
      }
    }
    return null;
  }
}

export const downloadStore = new DownloadStore();

export function useBackgroundDownloads(): BackgroundDownloadTask[] {
  return useSyncExternalStore(downloadStore.subscribe, downloadStore.getSnapshot);
}
