import { NextRequest } from 'next/server';
import { parseFile } from '@/lib/fileParser';
import { getClientScope, scopeHeaders } from '@/lib/clientScope';
import { createSseStream, sseResponse } from '@/lib/sse';
import { trainPages } from '@/lib/training';
import { getUploadTooLargeMessage, MAX_DIRECT_UPLOAD_BYTES } from '@/lib/uploadLimits';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const clientScope = getClientScope(request);
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_DIRECT_UPLOAD_BYTES) {
    return new Response(
      `data: ${JSON.stringify({ error: getUploadTooLargeMessage() })}\n\n`,
      { status: 413, headers: { 'Content-Type': 'text/event-stream', ...scopeHeaders(clientScope) } }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return new Response(
      `data: ${JSON.stringify({ error: 'Failed to read uploaded file' })}\n\n`,
      { status: 400, headers: { 'Content-Type': 'text/event-stream', ...scopeHeaders(clientScope) } }
    );
  }

  const sse = createSseStream();

  (async () => {
    try {
      const file = formData.get('file') as File | null;
      const subjectName = (formData.get('subjectName') as string | null)?.trim();
      const subjectId = formData.get('subjectId') as string | null;
      const description = (formData.get('description') as string | null)?.trim();

      if (!file) { await sse.send({ error: 'No file provided' }); return; }
      if (file.size > MAX_DIRECT_UPLOAD_BYTES) {
        await sse.send({ error: getUploadTooLargeMessage(file.name) });
        return;
      }
      if (!subjectName && !subjectId) { await sse.send({ error: 'Subject name or ID is required' }); return; }

      await sse.send({ stage: 'parsing', progress: 15, message: 'Extracting text from file…' });

      const buffer = Buffer.from(await file.arrayBuffer());
      let pages;
      try {
        pages = await parseFile(buffer, file.name, file.type);
      } catch (err: unknown) {
        await sse.send({ error: `Could not parse file: ${String(err)}` });
        return;
      }

      await trainPages({
        scope: clientScope.scope,
        pages,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        subjectName,
        subjectId: subjectId || undefined,
        description,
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
