import { getEmbeddingModelName, getGeminiClient } from './gemini';

export async function generateEmbedding(text: string): Promise<number[]> {
  const model = getGeminiClient().getGenerativeModel({ model: getEmbeddingModelName() });
  const result = await model.embedContent(text.slice(0, 10000));
  return result.embedding.values;
}

export async function generateEmbeddings(
  texts: string[],
  onProgress?: (completed: number, total: number) => Promise<void> | void
): Promise<number[][]> {
  const embeddingModel = getEmbeddingModelName();
  const model = getGeminiClient().getGenerativeModel({ model: embeddingModel });
  const BATCH = 100;
  const results: number[][] = [];

  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH).map((t) => t.slice(0, 10000));
    const result = await model.batchEmbedContents({
      requests: batch.map((text) => ({
        content: { role: 'user', parts: [{ text }] },
        model: `models/${embeddingModel}`,
      })),
    });
    results.push(...result.embeddings.map((e) => e.values));
    await onProgress?.(Math.min(i + batch.length, texts.length), texts.length);
  }

  return results;
}
