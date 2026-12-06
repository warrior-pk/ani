/**
 * Chunked transfer codec for the content-script → offscreen seam. Binary
 * files travel as base64 chunks because chrome.runtime messaging is JSON-only.
 * Chunks are keyed by fileIndex so duplicate filenames never collide.
 *
 * This file is intentionally import-free: it loads as a classic content
 * script (ahead of picker.js, via manifest order) AND as a side-effect
 * import for extension modules and Node tests. Both worlds reach the same
 * implementation — `window.__ATC.transfer` on pages, `globalThis`
 * `.__ATC_TRANSFER` in modules — so the chunk size, envelope shape, and
 * ordering rule live in exactly one place. See `popup/chunk-codec.ts` for
 * the typed module facade.
 */
(() => {
  const CHUNK_BYTES = 1.5 * 1024 * 1024;

  function bytesToBase64(buffer: ArrayBuffer | Uint8Array) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = '';
    const STEP = 0x8000;
    for (let i = 0; i < bytes.length; i += STEP) {
      binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + STEP)));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64: string) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function combineChunks(chunks: Uint8Array[]) {
    const total = chunks.reduce((n: number, c: Uint8Array) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }

  async function encodeBatchChunks(batchId: string, filesSpec: any[], chunkBytes = CHUNK_BYTES) {
    const messages = [];
    for (let fileIndex = 0; fileIndex < filesSpec.length; fileIndex++) {
      const spec = filesSpec[fileIndex];
      let bytes;
      if (spec instanceof File || (spec && typeof spec.arrayBuffer === 'function')) {
        bytes = new Uint8Array(await spec.arrayBuffer());
      } else if (typeof spec.content === 'string') {
        bytes = new TextEncoder().encode(spec.content);
      } else {
        bytes = spec.bytes instanceof Uint8Array ? spec.bytes : new Uint8Array(spec.bytes || []);
      }
      const mime = spec.type || spec.mime || '';
      const total = Math.max(1, Math.ceil(bytes.length / chunkBytes));
      for (let i = 0; i < total; i++) {
        const slice = bytes.subarray(i * chunkBytes, (i + 1) * chunkBytes);
        messages.push({
          type: 'ATC_CHUNK',
          batchId,
          fileIndex,
          name: spec.name,
          mime,
          size: bytes.length,
          index: i,
          total,
          b64: bytesToBase64(slice),
        });
      }
    }
    return messages;
  }

  /** Reassembles ATC_CHUNK envelopes into Files in original batch order. */
  function createChunkStore() {
    const batches = new Map<
      string,
      {
        files: Map<string, { name: string; chunks: Uint8Array[]; total: number; size: number; mime: string }>;
        order: string[];
      }
    >();

    return {
      storeChunk(msg: any) {
        let batch = batches.get(msg.batchId);
        if (!batch) {
          batch = { files: new Map(), order: [] };
          batches.set(msg.batchId, batch);
        }
        // fileIndex keeps duplicate filenames in one batch distinct.
        const fileKey = typeof msg.fileIndex === 'number' ? `${msg.fileIndex}::${msg.name}` : msg.name;
        if (!batch.files.has(fileKey)) {
          batch.files.set(fileKey, {
            name: msg.name,
            chunks: [],
            total: msg.total,
            size: msg.size,
            mime: msg.mime,
          });
          batch.order.push(fileKey);
        }
        const file = batch.files.get(fileKey)!;
        if (file.chunks.length !== msg.index) throw new Error('chunks arrived out of order');
        file.chunks.push(base64ToBytes(msg.b64));
      },

      takeFiles(batchId: string) {
        const batch = batches.get(batchId);
        if (!batch || !batch.order.length) return [];
        batches.delete(batchId);
        return batch.order.map((key: string) => {
          const spec = batch.files.get(key)!;
          return new File([combineChunks(spec.chunks)], spec.name, {
            type: spec.mime || 'application/octet-stream',
          });
        });
      },
    };
  }

  const codec = {
    CHUNK_BYTES,
    bytesToBase64,
    base64ToBytes,
    combineChunks,
    encodeBatchChunks,
    createChunkStore,
  };

  (globalThis as any).__ATC_TRANSFER = codec;
  try {
    if (typeof window !== 'undefined') {
      const atc = ((window as any).__ATC = (window as any).__ATC || {});
      atc.transfer = codec;
    }
  } catch {
    /* no window here (Node test runner); the globalThis install is enough */
  }
})();
