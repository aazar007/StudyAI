import { getChatModelName, getGeminiClient } from './gemini';

export interface ParsedPage {
  text: string;
  pageNumber?: number;
}

export async function parseFile(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<ParsedPage[]> {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';

  if (ext === 'txt' || mimeType === 'text/plain') {
    return [{ text: buffer.toString('utf-8') }];
  }
  if (ext === 'pdf' || mimeType === 'application/pdf') {
    return parsePDF(buffer);
  }
  if (ext === 'docx' || mimeType.includes('wordprocessingml')) {
    return parseDocx(buffer);
  }
  if (ext === 'pptx' || mimeType.includes('presentationml')) {
    return parsePptx(buffer);
  }
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) {
    return parseImage(buffer, mimeType);
  }

  throw new Error(`Unsupported file type: .${ext || mimeType}`);
}

async function parsePDF(buffer: Buffer): Promise<ParsedPage[]> {
  // Dynamic import avoids the pdf-parse test file issue during build
  const pdfParse = (await import('pdf-parse')).default;
  const data = await pdfParse(buffer);

  if (!data.text?.trim()) return [];

  // Distribute text across pages proportionally
  const totalPages = Math.max(data.numpages, 1);
  const charsPerPage = Math.ceil(data.text.length / totalPages);
  const pages: ParsedPage[] = [];

  for (let i = 0; i < totalPages; i++) {
    const text = data.text.slice(i * charsPerPage, (i + 1) * charsPerPage).trim();
    if (text) pages.push({ text, pageNumber: i + 1 });
  }

  return pages.length > 0 ? pages : [{ text: data.text, pageNumber: 1 }];
}

async function parseDocx(buffer: Buffer): Promise<ParsedPage[]> {
  const mammoth = await import('mammoth');
  const result = await mammoth.extractRawText({ buffer });
  return result.value.trim() ? [{ text: result.value }] : [];
}

async function parsePptx(buffer: Buffer): Promise<ParsedPage[]> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buffer);

  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const n = (s: string) => parseInt(s.match(/slide(\d+)/)?.[1] ?? '0');
      return n(a) - n(b);
    });

  const pages: ParsedPage[] = [];
  for (let i = 0; i < slideFiles.length; i++) {
    const xml = await zip.files[slideFiles[i]].async('text');
    const textParts = (xml.match(/<a:t[^>]*>([^<]*)<\/a:t>/g) ?? [])
      .map((m) => m.replace(/<[^>]*>/g, '').trim())
      .filter((t) => t.length > 0);
    const text = textParts.join(' ').trim();
    if (text) pages.push({ text, pageNumber: i + 1 });
  }

  return pages;
}

async function parseImage(buffer: Buffer, mimeType: string): Promise<ParsedPage[]> {
  const model = getGeminiClient().getGenerativeModel({ model: getChatModelName() });

  const result = await model.generateContent([
    {
      inlineData: {
        data: buffer.toString('base64'),
        mimeType: mimeType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
      },
    },
    'Extract and transcribe ALL text from this image. Include equations, labels, and any visible text. Output plain text only.',
  ]);

  const text = result.response.text().trim();
  return text ? [{ text }] : [];
}
