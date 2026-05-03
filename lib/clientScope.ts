import { createHash, randomUUID } from 'crypto';

const DEVICE_COOKIE = 'studyai_device_id';

function parseCookie(header: string | null, name: string) {
  if (!header) return null;
  const match = header
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function createDeviceCookie(deviceId: string) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${DEVICE_COOKIE}=${encodeURIComponent(deviceId)}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${secure}`;
}

export interface ClientScope {
  scope: string;
  setCookie?: string;
}

export function getClientScope(request: Request): ClientScope {
  const existingDeviceId = parseCookie(request.headers.get('cookie'), DEVICE_COOKIE);
  const deviceId = existingDeviceId || randomUUID();
  const hash = createHash('sha256').update(deviceId).digest('hex').slice(0, 16);

  return {
    scope: `device-${hash}`,
    setCookie: existingDeviceId ? undefined : createDeviceCookie(deviceId),
  };
}

export function scopeHeaders(clientScope: ClientScope): HeadersInit | undefined {
  return clientScope.setCookie ? { 'Set-Cookie': clientScope.setCookie } : undefined;
}
