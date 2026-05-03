import { NextRequest } from 'next/server';
import { createSseStream, sseResponse } from '@/lib/sse';
import { getClientScope, scopeHeaders } from '@/lib/clientScope';
import { trainPages } from '@/lib/training';
import { getUploadTooLargeMessage, MAX_DIRECT_UPLOAD_BYTES } from '@/lib/uploadLimits';
import type { ParsedPage } from '@/lib/fileParser';

export const runtime = 'nodejs';
export const maxDuration = 300;

interface TrainTextPayload {
  pages?: ParsedPage[];
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  subjectName?: string;
  subjectId?: string;
  description?: string;
}

function cleanPages(pages: unknown): ParsedPage[] {
  if (!Array.isArray(pages)) return [];

  const cleaned: ParsedPage[] = [];
  for (const page of pages) {
    if (!page || typeof page !== 'object') continue;
    const item = page as { text?: unknown; pageNumber?: unknown };
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    cleaned.push({
      text,
      pageNumber: typeof item.pageNumber === 'number' ? item.pageNumber : undefined,
    });
  }

  return cleaned;
}

export async function POST(request: NextRequest) {
  const clientScope = getClientScope(request);
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_DIRECT_UPLOAD_BYTES) {
    return new Response(
      `data: ${JSON.stringify({ error: getUploadTooLargeMessage() })}\n\n`,
      { status: 413, headers: { 'Content-Type': 'text/event-stream', ...scopeHeaders(clientScope) } }
    );
  }

  let payload: TrainTextPayload;
  try {
    payload = await request.json();
  } catch {
    return new Response(
      `data: ${JSON.stringify({ error: 'Failed to read extracted text' })}\n\n`,
      { status: 400, headers: { 'Content-Type': 'text/event-stream', ...scopeHeaders(clientScope) } }
    );
  }

  const sse = createSseStream();

  (async () => {
    try {
      const pages = cleanPages(payload.pages);
      if (pages.length === 0) {
        await sse.send({ error: 'No readable text found in the presentation.' });
        return;
      }

      await trainPages({
        scope: clientScope.scope,
        pages,
        fileName: payload.fileName || 'extracted-text',
        fileType: payload.fileType || 'text/plain',
        fileSize: payload.fileSize || 0,
        subjectName: payload.subjectName?.trim(),
        subjectId: payload.subjectId || undefined,
        description: payload.description?.trim(),
        send: sse.send,
      });
    } catch (err: unknown) {
      await sse.send({ error: String(err) });
    } finally {
      await sse.close();
    }
  })();

  return sseResponse(sse.readable, { headers: scopeHeaders(clientScope) });
}
