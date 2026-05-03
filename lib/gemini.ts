import { GoogleGenerativeAI } from '@google/generative-ai';

let client: GoogleGenerativeAI | null = null;

export function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  client ??= new GoogleGenerativeAI(apiKey);
  return client;
}

export function getChatModelName() {
  return process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
}

export function getEmbeddingModelName() {
  return process.env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001';
}
