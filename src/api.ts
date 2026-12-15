import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AgyStatus,
  AppSettings,
  Book,
  ChatStreamPayload,
  ChatTurnResult,
  ComfyUiStatus,
  CreateBookInput,
  ExportResult,
  ImageProgressPayload,
  LibraryImage,
  Message,
  SaveSettingsInput,
  StoryIdea,
  ThemeSuggestion,
  UpdateBookInput,
  Work,
  WorkStreamPayload,
} from "./types";

export function toAssetUrl(filePath: string | null | undefined): string | null {
  if (!filePath) return null;
  try {
    return convertFileSrc(filePath);
  } catch {
    return null;
  }
}

export const api = {
  checkAgyStatus: () => invoke<AgyStatus>("check_agy_status"),
  checkComfyUiStatus: (url: string) => invoke<ComfyUiStatus>("check_comfyui_status", { url }),
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (input: SaveSettingsInput) =>
    invoke<AppSettings>("save_settings", { input }),

  generateRandomThemes: (isAdult: boolean) =>
    invoke<ThemeSuggestion[]>("generate_random_themes", { isAdult }),
  generateStoryIdeas: (theme: string, isAdult: boolean) =>
    invoke<StoryIdea[]>("generate_story_ideas", { theme, isAdult }),

  listBooks: () => invoke<Book[]>("list_books"),
  getBook: (bookId: string) => invoke<Book>("get_book", { bookId }),
  createBook: (input: CreateBookInput) => invoke<Book>("create_book", { input }),
  updateBook: (input: UpdateBookInput) => invoke<Book>("update_book", { input }),
  deleteBook: (bookId: string) => invoke<void>("delete_book", { bookId }),
  setBookCover: (bookId: string, imageId: string) =>
    invoke<Book>("set_book_cover", { bookId, imageId }),

  listMessages: (bookId: string) => invoke<Message[]>("list_messages", { bookId }),
  resetBookChat: (bookId: string) => invoke<void>("reset_book_chat", { bookId }),
  startBookOpening: (bookId: string) =>
    invoke<ChatTurnResult>("start_book_opening", { bookId }),
  sendChatMessage: (bookId: string, content: string) =>
    invoke<ChatTurnResult>("send_chat_message", { bookId, content }),
  refreshChoices: (bookId: string, messageId: string) =>
    invoke<Message>("refresh_choices", { bookId, messageId }),
  regenerateLastTurn: (bookId: string) =>
    invoke<ChatTurnResult>("regenerate_last_turn", { bookId }),

  listImages: (bookId: string) => invoke<LibraryImage[]>("list_images", { bookId }),
  generateSceneImage: (params: {
    bookId: string;
    messageId?: string | null;
    prompt: string;
    sceneTitle?: string | null;
    caption?: string | null;
    turnIndex?: number | null;
  }) =>
    invoke<LibraryImage>("generate_scene_image", {
      bookId: params.bookId,
      messageId: params.messageId ?? null,
      prompt: params.prompt,
      sceneTitle: params.sceneTitle ?? null,
      caption: params.caption ?? null,
      turnIndex: params.turnIndex ?? 0,
    }),
  deleteImage: (imageId: string) => invoke<void>("delete_image", { imageId }),

  listWorks: (bookId: string) => invoke<Work[]>("list_works", { bookId }),
  transformBookToWork: (params: {
    bookId: string;
    title: string;
    format: string;
    customInstruction: string;
  }) => invoke<Work>("transform_book_to_work", params),
  updateWork: (workId: string, title: string, contentMarkdown: string) =>
    invoke<Work>("update_work", { workId, title, contentMarkdown }),
  deleteWork: (workId: string) => invoke<void>("delete_work", { workId }),
  exportWork: (bookId: string, workId: string, exportFormat: "html" | "markdown") =>
    invoke<ExportResult>("export_work", { bookId, workId, exportFormat }),
  openInExplorer: (path: string) => invoke<void>("open_in_explorer", { path }),

  onChatStream: (cb: (payload: ChatStreamPayload) => void): Promise<UnlistenFn> =>
    listen<ChatStreamPayload>("chat-stream", (e) => cb(e.payload)),
  onWorkStream: (cb: (payload: WorkStreamPayload) => void): Promise<UnlistenFn> =>
    listen<WorkStreamPayload>("work-stream", (e) => cb(e.payload)),
  onImageProgress: (cb: (payload: ImageProgressPayload) => void): Promise<UnlistenFn> =>
    listen<ImageProgressPayload>("image-progress", (e) => cb(e.payload)),
};
