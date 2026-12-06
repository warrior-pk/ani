export interface ATCPlatformAdapter {
  id: string;
  name?: string;
  inputSelectors?: string[];
  attachSelectors?: string[];
  findInput?: (adapter: ATCPlatformAdapter) => HTMLElement | null;
  findAttachButton?: (adapter: ATCPlatformAdapter, composer: HTMLElement | null) => HTMLElement | null;
  insertText?: (el: HTMLElement, text: string) => { ok: boolean; method?: string; insertedChars?: number; note?: string };
  postInsert?: ((el: HTMLElement) => void) | null;
  allowGenericFallback?: boolean;
}

export interface ATCDomNamespace {
  findInput(adapter: ATCPlatformAdapter): HTMLElement | null;
  findAttachButton(adapter: ATCPlatformAdapter, composer?: HTMLElement | null): HTMLElement | null;
  findGenericComposer(): HTMLElement | null;
  insertInto(el: HTMLElement, text: string): { ok: boolean; method: string; insertedChars: number; note?: string };
  verifyGrowth(beforeLen: number, afterLen: number, textLen: number): boolean;
}

export interface ATCBatchFileView {
  name: string;
  state: 'pending' | 'working' | 'done' | 'error';
  words?: number;
  note?: string;
  error?: string | null;
  hint?: string | null;
}

export interface ATCBatchView {
  id?: string;
  phase: 'converting' | 'inserting' | 'done' | 'error' | 'ready';
  count?: number;
  files: ATCBatchFileView[];
  message?: string;
  full?: string;
  oversize?: boolean;
  stats?: {
    files: number;
    failed: number;
    words: number;
    chars: number;
    tokensEst: number;
  } | null;
  truncated?: boolean;
  inserted?: boolean;
  platform?: string;
  elapsedMs?: number;
}

export interface ATCUiNamespace {
  positionButton(): void;
  setBusy(on: boolean, kind?: string): void;
  toast(batch: ATCBatchView): void;
  hideToast(): void;
  readonly visible: boolean;
}

export interface ATCAppearanceNamespace {
  /** Fixed top-layer z-index shared by every in-page surface. */
  topZ: string;
  /** The platform appearance profile stylesheet for shadow-DOM surfaces. */
  profileCss: string;
  siteId(): 'chatgpt' | 'gemini' | 'claude' | null;
  isDark(): boolean;
  registerSurface(el: HTMLElement): void;
  applyTheme(): void;
}

export interface ATCPickerNamespace {
  openPicker(accept?: string, kind?: string): void;
  runBatch(files: File[]): Promise<void>;
  bytesToBase64(buffer: ArrayBuffer | Uint8Array): string;
}

export interface ATCRuntime {
  gen?: string | null;
  dom: ATCDomNamespace;
  appearance: ATCAppearanceNamespace;
  transfer: import('./popup/chunk-codec.js').ATCTransferCodec;
  ui: ATCUiNamespace;
  picker: ATCPickerNamespace;
  register(adapter: ATCPlatformAdapter): void;
  hello(): void;
  active(): ATCPlatformAdapter | null;
  getComposer(): HTMLElement | null;
  getAttachButton(): HTMLElement | null;
  createDeliveryCache(limit: number): { has(batchId: string): boolean; remember(batchId: string): void };
}

declare global {
  interface Window {
    __ATC: ATCRuntime;
    __offscreenTest?: (
      filesSpec: Array<{ name: string; mime?: string; content?: string; bytes?: Uint8Array }>
    ) => Promise<{
      ok: boolean;
      files: Array<{ name: string; ok: boolean; error: string | null }>;
      bundle: string | null;
      stats: { files: number; failed: number; words: number; chars: number; tokensEst: number } | null;
    }>;
    XLSX?: any;
    JSZip?: any;
    mammoth?: any;
    TurndownService?: any;
    turndownPluginGfm?: any;
    Tesseract?: any;
  }
}
