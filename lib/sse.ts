export function createSseStream() {
  const encoder = new TextEncoder();
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();

  const send = async (data: object | string) => {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    try {
      await writer.write(encoder.encode(`data: ${payload}\n\n`));
    } catch {
      // The client disconnected. The caller can keep cleanup logic simple.
    }
  };

  const close = async () => {
    try {
      await writer.close();
    } catch {
      // Already closed.
    }
  };

  return { readable: stream.readable, send, close };
}

export function sseResponse(readable: ReadableStream<Uint8Array>, init?: ResponseInit) {
  return new Response(readable, {
    ...init,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...init?.headers,
    },
  });
}
