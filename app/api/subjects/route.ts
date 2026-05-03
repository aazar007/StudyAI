import { NextRequest } from 'next/server';
import { getSubjects, createSubject } from '@/lib/db';
import { getClientScope, scopeHeaders } from '@/lib/clientScope';
import { jsonNoStore } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const clientScope = getClientScope(request);
  try {
    const subjects = await getSubjects(clientScope.scope);
    return jsonNoStore(subjects, { headers: scopeHeaders(clientScope) });
  } catch (err: unknown) {
    return jsonNoStore({ error: String(err) }, { status: 500, headers: scopeHeaders(clientScope) });
  }
}

export async function POST(request: NextRequest) {
  const clientScope = getClientScope(request);
  try {
    const { name, description } = await request.json();
    if (!name?.trim()) {
      return jsonNoStore({ error: 'Subject name is required' }, { status: 400, headers: scopeHeaders(clientScope) });
    }
    const subject = await createSubject(clientScope.scope, name.trim(), description?.trim() || undefined);
    return jsonNoStore(subject, { status: 201, headers: scopeHeaders(clientScope) });
  } catch (err: unknown) {
    return jsonNoStore({ error: String(err) }, { status: 500, headers: scopeHeaders(clientScope) });
  }
}
