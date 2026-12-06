/** Plain text family: .txt .md .markdown .log .text .srt .vtt — content is already LLM-ready. */
import { decodeText, cleanMd } from './util.js';

const KEEP_AS_IS = new Set(['txt', 'md', 'markdown', 'text', 'log', 'srt', 'vtt', 'rst']);

export function convert(file: File, _ctx?: any) {
  return file.arrayBuffer().then((buf) => {
    const { text, encoding } = decodeText(buf);
    const markdown = cleanMd(text);
    return {
      markdown,
      warnings: encoding.startsWith('Windows') ? [`Decoded as ${encoding} — some characters may look off.`] : [],
      meta: { kind: 'text' },
    };
  });
}

export const extensions = KEEP_AS_IS;
