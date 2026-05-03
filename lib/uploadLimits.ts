export const VERCEL_FUNCTION_PAYLOAD_LIMIT_BYTES = 4.5 * 1024 * 1024;

// Keep room for multipart form-data fields and headers so Vercel does not
// reject the request before our API route can return a friendly error.
export const MAX_DIRECT_UPLOAD_BYTES = 4 * 1024 * 1024;

export function formatUploadLimit(bytes = MAX_DIRECT_UPLOAD_BYTES) {
  return `${Math.floor(bytes / (1024 * 1024))} MB`;
}

export function getUploadTooLargeMessage(fileName?: string) {
  const prefix = fileName ? `"${fileName}" is too large.` : 'This file is too large.';
  return `${prefix} Vercel Functions can only receive small request bodies, so upload a file under ${formatUploadLimit()} or split the chapter into smaller files.`;
}
