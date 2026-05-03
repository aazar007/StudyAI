import { NextRequest } from 'next/server';
import { getSubject, deleteSubject, getFilesBySubject } from '@/lib/db';
import { deleteChunks } from '@/lib/vectorStore';
import { getClientScope, scopeHeaders } from '@/lib/clientScope';
import { jsonNoStore } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientScope = getClientScope(_request);
  try {
    const { id } = await params;
    const subject = await getSubject(clientScope.scope, id);
    if (!subject) return jsonNoStore({ error: 'Not found' }, { status: 404, headers: scopeHeaders(clientScope) });
    const files = await getFilesBySubject(clientScope.scope, id);
    return jsonNoStore({ ...subject, files }, { headers: scopeHeaders(clientScope) });
  } catch (err: unknown) {
    return jsonNoStore({ error: String(err) }, { status: 500, headers: scopeHeaders(clientScope) });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientScope = getClientScope(_request);
  try {
    const { id } = await params;
    await deleteChunks(clientScope.scope, id);
    const deleted = await deleteSubject(clientScope.scope, id);
    if (!deleted) return jsonNoStore({ error: 'Not found' }, { status: 404, headers: scopeHeaders(clientScope) });
    return jsonNoStore({ success: true }, { headers: scopeHeaders(clientScope) });
  } catch (err: unknown) {
    return jsonNoStore({ error: String(err) }, { status: 500, headers: scopeHeaders(clientScope) });
  }
}
