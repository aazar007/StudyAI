const CHUNK_SIZE = 1400;
const OVERLAP_SIZE = 200;

export interface TextChunk {
  text: string;
  pageNumber?: number;
}

export function chunkText(text: string, pageNumber?: number): TextChunk[] {
  if (!text?.trim()) return [];

  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 20);
  const chunks: TextChunk[] = [];
  let current = '';

  for (const para of paragraphs) {
    if (current.length + para.length > CHUNK_SIZE && current.length > 0) {
      chunks.push({ text: current.trim(), pageNumber });
      // Keep overlap from end of current chunk
      const words = current.split(' ');
      current = words.slice(-Math.floor(OVERLAP_SIZE / 6)).join(' ') + '\n\n' + para;
    } else {
      current += (current ? '\n\n' : '') + para;
    }
  }

  if (current.trim().length > 50) {
    chunks.push({ text: current.trim(), pageNumber });
  }

  // Split any oversized chunks by sentence
  const result: TextChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.text.length <= CHUNK_SIZE * 1.5) {
      result.push(chunk);
      continue;
    }
    const sentences = chunk.text.split(/(?<=[.!?])\s+/);
    let sub = '';
    for (const sentence of sentences) {
      if (sub.length + sentence.length > CHUNK_SIZE && sub.length > 0) {
        result.push({ text: sub.trim(), pageNumber });
        sub = sentence;
      } else {
        sub += (sub ? ' ' : '') + sentence;
      }
    }
    if (sub.trim().length > 50) result.push({ text: sub.trim(), pageNumber });
  }

  return result;
}
