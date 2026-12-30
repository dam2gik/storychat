import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AgyStatus,
  AnimateImageInput,
  AnimateImageResult,
  AppSettings,
  BackupEntry,
  BackupResult,
  Book,
  CharacterProfile,
  ChatStreamPayload,
  ChatTurnResult,
  ComfyUiStatus,
  CreateBookInput,
  CreateVoiceSampleInput,
  EditImageInput,
  EditImageResult,
  EmbeddedPromptEngineStatus,
  EngineDiagnostics,
  EngineInstallProgressPayload,
  EnhancedStudioPrompt,
  ExportImagesResult,
  ExportResult,
  FaceLockStatus,
  GenerateStudioImageInput,
  GenerateVoiceInput,
  GoogleDriveDetectedFolder,
  GoogleDriveOAuthResult,
  GoogleDriveRemoteFolder,
  GoogleDriveSyncResult,
  HardwareProfile,
  ImageProgressPayload,
  LibraryImage,
  LlmStatus,
  LocalArtEngineStatus,
  LorebookEntry,
  Message,
  MessageChoicesUpdatedPayload,
  ModelDownloadProgressPayload,
  RestoreResult,
  SaveSettingsInput,
  StoryIdea,
  StudioImage,
  StudioVoice,
  ThemeSuggestion,
  UpdateBookInput,
  UpdateInfo,
  UpdateProgressPayload,
  UpsertCharacterInput,
  UpsertLorebookEntryInput,
  VoiceEngineProgressPayload,
  VoiceEngineStatus,
  VoiceSample,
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
  checkLlmStatus: (baseUrl: string, apiKey: string) =>
    invoke<LlmStatus>("check_llm_status", { baseUrl, apiKey }),
  getLocalArtEngineStatus: () => invoke<LocalArtEngineStatus>("get_local_art_engine_status"),
  startLocalArtEngine: () => invoke<LocalArtEngineStatus>("start_local_art_engine"),
  installLocalArtEngine: () => invoke<LocalArtEngineStatus>("install_local_art_engine"),
  getHardwareProfile: () => invoke<HardwareProfile>("get_hardware_profile"),
  getEngineDiagnostics: () => invoke<EngineDiagnostics>("get_engine_diagnostics"),
  getEmbeddedPromptEngineStatus: () =>
    invoke<EmbeddedPromptEngineStatus>("get_embedded_prompt_engine_status"),
  installEmbeddedPromptEngine: () =>
    invoke<EmbeddedPromptEngineStatus>("install_embedded_prompt_engine"),
  downloadEmbeddedLlmModel: (params: {
    modelId: string;
    downloadUrl: string;
    fileName: string;
  }) =>
    invoke<string>("download_embedded_llm_model", {
      modelId: params.modelId,
      downloadUrl: params.downloadUrl,
      fileName: params.fileName,
    }),
  deleteEmbeddedLlmModel: (fileName: string) =>
    invoke<void>("delete_embedded_llm_model", { fileName }),
  downloadComfyuiModel: (params: {
    modelId: string;
    downloadUrl: string;
    fileName: string;
    apiToken?: string | null;
  }) =>
    invoke<string>("download_comfyui_model", {
      modelId: params.modelId,
      downloadUrl: params.downloadUrl,
      fileName: params.fileName,
      apiToken: params.apiToken ?? null,
    }),
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  downloadAndInstallUpdate: (downloadUrl: string, assetName: string) =>
    invoke<string>("download_and_install_update", { downloadUrl, assetName }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (input: SaveSettingsInput) =>
    invoke<AppSettings>("save_settings", { input }),
  exportSettingsBackup: () => invoke<string>("export_settings_backup"),
  importSettingsJson: (rawJson: string) =>
    invoke<AppSettings>("import_settings_json", { rawJson }),
  resetSettings: (keepSetupCompleted = true) =>
    invoke<AppSettings>("reset_settings", { keepSetupCompleted }),

  generateRandomThemes: (isAdult: boolean) =>
    invoke<ThemeSuggestion[]>("generate_random_themes", { isAdult }),
  generateStoryIdeas: (theme: string, isAdult: boolean, playerGender?: string) =>
    invoke<StoryIdea[]>("generate_story_ideas", {
      theme,
      isAdult,
      playerGender: playerGender || null,
    }),

  listBooks: () => invoke<Book[]>("list_books"),
  getBook: (bookId: string) => invoke<Book>("get_book", { bookId }),
  createBook: (input: CreateBookInput) => invoke<Book>("create_book", { input }),
  updateBook: (input: UpdateBookInput) => invoke<Book>("update_book", { input }),
  updateBookStoryMemory: (bookId: string, memory: string) =>
    invoke<Book>("update_book_story_memory", { bookId, memory }),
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
  updateMessageContent: (messageId: string, content: string) =>
    invoke<Message>("update_message_content", { messageId, content }),
  rewindChatToMessage: (bookId: string, messageId: string) =>
    invoke<Message[]>("rewind_chat_to_message", { bookId, messageId }),

  listImages: (bookId: string) => invoke<LibraryImage[]>("list_images", { bookId }),
  repairSceneImage: (repair: import("./types").DetailRepair) =>
    invoke<LibraryImage>("repair_scene_image", { repair }),
  generateSceneImage: (params: {
    bookId: string;
    messageId?: string | null;
    prompt: string;
    sceneTitle?: string | null;
    caption?: string | null;
    turnIndex?: number | null;
    useCustomPrompt?: boolean;
    automatic?: boolean;
  }) =>
    invoke<LibraryImage>("generate_scene_image", {
      bookId: params.bookId,
      messageId: params.messageId ?? null,
      prompt: params.prompt,
      sceneTitle: params.sceneTitle ?? null,
      caption: params.caption ?? null,
      turnIndex: params.turnIndex ?? 0,
      useCustomPrompt: params.useCustomPrompt ?? false,
      automatic: params.automatic ?? false,
    }),
  toggleImageFavorite: (imageId: string) =>
    invoke<boolean>("toggle_image_favorite", { imageId }),
  deleteImage: (imageId: string) => invoke<void>("delete_image", { imageId }),
  deleteImages: (imageIds: string[]) =>
    invoke<number>("delete_images", { imageIds }),
  deleteAllBookImages: (bookId: string) =>
    invoke<number>("delete_all_book_images", { bookId }),
  exportBookImages: (bookId: string, imageIds: string[], format: "folder" | "zip") =>
    invoke<ExportImagesResult>("export_book_images", { bookId, imageIds, format }),

  listCharacters: (bookId: string) =>
    invoke<CharacterProfile[]>("list_characters", { bookId }),
  upsertCharacter: (input: UpsertCharacterInput) =>
    invoke<CharacterProfile>("upsert_character", { input }),
  deleteCharacter: (characterId: string) =>
    invoke<void>("delete_character", { characterId }),
  adjustCharacterAffinity: (
    characterId: string,
    delta: number,
    relationshipNote?: string | null
  ) =>
    invoke<CharacterProfile>("adjust_character_affinity", {
      characterId,
      delta,
      relationshipNote: relationshipNote ?? null,
    }),
  listLorebookEntries: (bookId: string) =>
    invoke<LorebookEntry[]>("list_lorebook_entries", { bookId }),
  upsertLorebookEntry: (input: UpsertLorebookEntryInput) =>
    invoke<LorebookEntry>("upsert_lorebook_entry", { input }),
  deleteLorebookEntry: (entryId: string) =>
    invoke<void>("delete_lorebook_entry", { entryId }),
  generateCharacterDesign: (bookId: string, characterId: string) =>
    invoke<CharacterProfile>("generate_character_design", { bookId, characterId }),
  generateCharacterAvatar: (
    bookId: string,
    characterId: string,
    randomizeSeed = false
  ) =>
    invoke<CharacterProfile>("generate_character_avatar", {
      bookId,
      characterId,
      randomizeSeed,
    }),

  listStudioImages: () => invoke<StudioImage[]>("list_studio_images"),
  generateStudioImage: (input: GenerateStudioImageInput) =>
    invoke<StudioImage>("generate_studio_image", { input }),
  enhanceStudioPrompt: (prompt: string, modelName?: string, safeMode = true) =>
    invoke<EnhancedStudioPrompt>("enhance_studio_prompt", {
      prompt,
      modelName: modelName || null,
      safeMode,
    }),
  toggleStudioImageFavorite: (imageId: string) =>
    invoke<boolean>("toggle_studio_image_favorite", { imageId }),
  sendStudioImageToBook: (
    studioImageId: string,
    bookId: string,
    target: "library" | "cover" | "character",
    characterId?: string
  ) =>
    invoke<string>("send_studio_image_to_book", {
      studioImageId,
      bookId,
      target,
      characterId: characterId || null,
    }),
  deleteStudioImage: (imageId: string) =>
    invoke<void>("delete_studio_image", { imageId }),
  deleteStudioImages: (imageIds: string[]) =>
    invoke<number>("delete_studio_images", { imageIds }),
  deleteAllStudioImages: () =>
    invoke<number>("delete_all_studio_images"),
  exportStudioImages: (imageIds: string[], format: "folder" | "zip") =>
    invoke<ExportImagesResult>("export_studio_images", { imageIds, format }),
  editImage: (input: EditImageInput) =>
    invoke<EditImageResult>("edit_image", { input }),
  animateImage: (input: AnimateImageInput) =>
    invoke<AnimateImageResult>("animate_image", { input }),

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
  getImageThumbnails: (paths: string[]) =>
    invoke<Record<string, string>>("get_image_thumbnails", { paths }),
  cancelImageGeneration: () => invoke<string>("cancel_image_generation"),
  freeComfyuiMemory: () => invoke<string>("free_comfyui_memory"),
  getFaceLockStatus: () => invoke<FaceLockStatus>("get_face_lock_status"),
  installFaceLockPack: () => invoke<FaceLockStatus>("install_face_lock_pack"),
  createFullBackup: (destination: "downloads" | "backups" = "downloads") =>
    invoke<BackupResult>("create_full_backup", { destination }),
  listBackups: () => invoke<BackupEntry[]>("list_backups"),
  pickBackupZip: () => invoke<string | null>("pick_backup_zip"),
  restoreFullBackup: (zipPath: string) =>
    invoke<RestoreResult>("restore_full_backup", { zipPath }),
  detectGdriveFolders: () =>
    invoke<GoogleDriveDetectedFolder[]>("detect_gdrive_folders"),
  pickGdriveSyncFolder: () =>
    invoke<string | null>("pick_gdrive_sync_folder"),
  startGdriveOauthLogin: (clientId: string, clientSecret?: string) =>
    invoke<GoogleDriveOAuthResult>("start_gdrive_oauth_login", {
      clientId,
      clientSecret: clientSecret || null,
    }),
  disconnectGdriveOauth: () =>
    invoke<AppSettings>("disconnect_gdrive_oauth"),
  listGdriveFolders: (parentId?: string | null) =>
    invoke<GoogleDriveRemoteFolder[]>("list_gdrive_folders", {
      parentId: parentId || null,
    }),
  createGdriveFolder: (name: string, parentId?: string | null) =>
    invoke<GoogleDriveRemoteFolder>("create_gdrive_folder", {
      name,
      parentId: parentId || null,
    }),
  uploadImagesToGdrive: (filePaths?: string[] | null) =>
    invoke<GoogleDriveSyncResult>("upload_images_to_gdrive", {
      filePaths: filePaths && filePaths.length > 0 ? filePaths : null,
    }),
  listGdriveUploadedPaths: () =>
    invoke<string[]>("list_gdrive_uploaded_paths"),
  deleteImagesFromGdrive: (filePaths: string[]) =>
    invoke<GoogleDriveSyncResult>("delete_images_from_gdrive", { filePaths }),
  syncGdriveNow: (direction: "auto" | "push" | "pull" = "auto") =>
    invoke<GoogleDriveSyncResult>("sync_gdrive_now", { direction }),
  openInExplorer: (path: string) => invoke<void>("open_in_explorer", { path }),
  quitApp: () => invoke<void>("quit_app"),

  // Local AI Voice Cloning & Studio (Qwen3-TTS)
  getVoiceEngineStatus: () => invoke<VoiceEngineStatus>("get_voice_engine_status"),
  installLocalVoiceEngine: () =>
    invoke<VoiceEngineStatus>("install_local_voice_engine"),
  startLocalVoiceEngine: () => invoke<VoiceEngineStatus>("start_local_voice_engine"),
  freeVoiceEngineMemory: () => invoke<string>("free_voice_engine_memory"),
  pickAudioFile: () => invoke<string | null>("pick_audio_file"),
  listVoiceSamples: () => invoke<VoiceSample[]>("list_voice_samples"),
  createVoiceSample: (input: CreateVoiceSampleInput) =>
    invoke<VoiceSample>("create_voice_sample", { input }),
  deleteVoiceSample: (sampleId: string) =>
    invoke<void>("delete_voice_sample", { sampleId }),
  listStudioVoices: () => invoke<StudioVoice[]>("list_studio_voices"),
  generateVoice: (input: GenerateVoiceInput) =>
    invoke<StudioVoice>("generate_voice", { input }),
  toggleStudioVoiceFavorite: (voiceId: string) =>
    invoke<boolean>("toggle_studio_voice_favorite", { voiceId }),
  deleteStudioVoice: (voiceId: string) =>
    invoke<void>("delete_studio_voice", { voiceId }),
  deleteAllStudioVoices: () => invoke<number>("delete_all_studio_voices"),

  onChatStream: (cb: (payload: ChatStreamPayload) => void): Promise<UnlistenFn> =>
    listen<ChatStreamPayload>("chat-stream", (e) => cb(e.payload)),
  onWorkStream: (cb: (payload: WorkStreamPayload) => void): Promise<UnlistenFn> =>
    listen<WorkStreamPayload>("work-stream", (e) => cb(e.payload)),
  onImageProgress: (cb: (payload: ImageProgressPayload) => void): Promise<UnlistenFn> =>
    listen<ImageProgressPayload>("image-progress", (e) => cb(e.payload)),
  onUpdateProgress: (cb: (payload: UpdateProgressPayload) => void): Promise<UnlistenFn> =>
    listen<UpdateProgressPayload>("update-progress", (e) => cb(e.payload)),
  onModelDownloadProgress: (
    cb: (payload: ModelDownloadProgressPayload) => void
  ): Promise<UnlistenFn> =>
    listen<ModelDownloadProgressPayload>("model-download-progress", (e) => cb(e.payload)),
  onEngineInstallProgress: (
    cb: (payload: EngineInstallProgressPayload) => void
  ): Promise<UnlistenFn> =>
    listen<EngineInstallProgressPayload>("engine-install-progress", (e) => cb(e.payload)),
  onEmbeddedLlmProgress: (
    cb: (payload: EngineInstallProgressPayload) => void
  ): Promise<UnlistenFn> =>
    listen<EngineInstallProgressPayload>("embedded-llm-progress", (e) => cb(e.payload)),
  onLocalArtEngineStatus: (
    cb: (payload: LocalArtEngineStatus) => void
  ): Promise<UnlistenFn> =>
    listen<LocalArtEngineStatus>("local-art-engine-status", (e) => cb(e.payload)),
  onCharactersUpdated: (
    cb: (bookId: string) => void
  ): Promise<UnlistenFn> =>
    listen<string>("characters-updated", (e) => cb(e.payload)),
  onMessageChoicesUpdated: (
    cb: (payload: MessageChoicesUpdatedPayload) => void
  ): Promise<UnlistenFn> =>
    listen<MessageChoicesUpdatedPayload>("message-choices-updated", (e) => cb(e.payload)),
  onGdriveSyncStatus: (
    cb: (payload: GoogleDriveSyncResult) => void
  ): Promise<UnlistenFn> =>
    listen<GoogleDriveSyncResult>("gdrive-sync-status", (e) => cb(e.payload)),
  onGdriveSyncedFilesUpdated: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>("gdrive-synced-files-updated", () => cb()),
  onVoiceEngineProgress: (
    cb: (payload: VoiceEngineProgressPayload) => void
  ): Promise<UnlistenFn> =>
    listen<VoiceEngineProgressPayload>("voice-engine-progress", (e) => cb(e.payload)),
};
