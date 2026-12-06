/**
 * Typed module facade over the shared chunked-transfer script
 * (`content/transfer.js`). The implementation lives there — import-free so
 * classic content scripts, extension modules, and Node tests all share it —
 * and this module only re-exports it with types for the offscreen engine.
 */
import '../content/transfer.js';

/** Typed view of the shared transfer codec installed by `content/transfer.js`. */
export interface ATCTransferCodec {
  CHUNK_BYTES: number;
  bytesToBase64(buffer: ArrayBuffer | Uint8Array): string;
  base64ToBytes(b64: string): Uint8Array;
  combineChunks(chunks: Uint8Array[]): Uint8Array;
  encodeBatchChunks(
    batchId: string,
    filesSpec: any[],
    chunkBytes?: number
  ): Promise<
    Array<{
      type: string;
      batchId: string;
      fileIndex: number;
      name: string;
      mime: string;
      size: number;
      index: number;
      total: number;
      b64: string;
    }>
  >;
  createChunkStore(): {
    storeChunk(msg: any): void;
    takeFiles(batchId: string): File[];
  };
}

const codec = (globalThis as any).__ATC_TRANSFER as ATCTransferCodec;

export const CHUNK_BYTES: number = codec.CHUNK_BYTES;

export function bytesToBase64(buffer: ArrayBuffer | Uint8Array): string {
  return codec.bytesToBase64(buffer);
}

export function base64ToBytes(b64: string): Uint8Array {
  return codec.base64ToBytes(b64);
}

export function combineChunks(chunks: Uint8Array[]): Uint8Array {
  return codec.combineChunks(chunks);
}

export function encodeBatchChunks(batchId: string, filesSpec: any[], chunkBytes = CHUNK_BYTES) {
  return codec.encodeBatchChunks(batchId, filesSpec, chunkBytes);
}

export function createChunkStore() {
  return codec.createChunkStore();
}
