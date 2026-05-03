import { v4 as uuidv4 } from 'uuid';
import { deleteJson, getJson, setJson } from './storage';

export interface Chunk {
  id: string;
  fileId: string;
  subjectId: string;
  text: string;
  embedding: number[];
  fileName?: string;
  pageNumber?: number;
  sectionTitle?: string;
}

function vectorKey(scope: string, subjectId: string) {
  return `vectors/${scope}/${subjectId}`;
}

export function getChunks(scope: string, subjectId: string): Promise<Chunk[]> {
  return getJson<Chunk[]>(vectorKey(scope, subjectId), []);
}

export async function addChunks(scope: string, subjectId: string, chunks: Chunk[]) {
  const existing = await getChunks(scope, subjectId);
  await setJson(vectorKey(scope, subjectId), [...existing, ...chunks]);
}

export function deleteChunks(scope: string, subjectId: string) {
  return deleteJson(vectorKey(scope, subjectId));
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export async function searchChunks(
  scope: string,
  subjectId: string,
  queryEmbedding: number[],
  topK = 5
): Promise<Array<Chunk & { similarity: number }>> {
  const chunks = await getChunks(scope, subjectId);
  if (chunks.length === 0) return [];

  return chunks
    .map((chunk) => ({ ...chunk, similarity: cosineSimilarity(queryEmbedding, chunk.embedding) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

export function createChunk(
  subjectId: string,
  fileId: string,
  text: string,
  embedding: number[],
  fileName?: string,
  pageNumber?: number,
  sectionTitle?: string
): Chunk {
  return { id: uuidv4(), fileId, subjectId, text, embedding, fileName, pageNumber, sectionTitle };
}
