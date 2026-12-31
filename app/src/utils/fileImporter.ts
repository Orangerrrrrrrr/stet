import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type SupportedDocFormat = 'pdf' | 'docx' | 'md' | 'txt';

export interface ImportedDocument {
  title: string;
  content: string;
  format: SupportedDocFormat;
  fileName: string;
}

export const ACCEPTED_FILE_EXTENSIONS = '.pdf,.docx,.txt,.md,.markdown';

function detectFormat(file: File): SupportedDocFormat | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.docx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  if (lower.endsWith('.txt') || file.type.startsWith('text/')) return 'txt';
  return null;
}

function cleanBaseName(fileName: string): string {
  return fileName.replace(/\.(pdf|docx|txt|md|markdown)$/i, '').trim() || '未命名文档';
}

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ImportDocumentOptions {
  onProgress?: (page: number, totalPages: number) => void;
}

async function parsePdfFile(
  file: File,
  onProgress?: (page: number, totalPages: number) => void
): Promise<string> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const pages: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    onProgress?.(p, pdf.numPages);
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = item.str;
      } else {
        currentLine += item.str;
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    pages.push(lines.join('\n'));

    // Yield to the main thread every 2 pages so large PDFs never freeze the UI
    if (p % 2 === 0 && p < pdf.numPages) {
      await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    }
  }

  return normalizeExtractedText(pages.join('\n\n'));
}

async function parseDocxFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: buffer });
  return normalizeExtractedText(result.value || '');
}

async function parseTextFile(file: File): Promise<string> {
  const text = await file.text();
  return normalizeExtractedText(text);
}

/**
 * Auto-detect and parse PDF, DOCX, TXT, or Markdown files entirely client-side.
 */
export async function importDocumentFile(
  file: File,
  options?: ImportDocumentOptions
): Promise<ImportedDocument> {
  const format = detectFormat(file);
  if (!format) {
    throw new Error(`暂不支持的文件格式「${file.name}」，请导入 PDF、DOCX、TXT 或 MD 文档。`);
  }

  let content = '';
  if (format === 'pdf') {
    content = await parsePdfFile(file, options?.onProgress);
  } else if (format === 'docx') {
    content = await parseDocxFile(file);
  } else {
    content = await parseTextFile(file);
  }

  if (!content) {
    throw new Error(`未能从「${file.name}」中提取到有效正文内容（如为扫描版图片 PDF 需先 OCR）。`);
  }

  let title = cleanBaseName(file.name);
  if (format === 'md') {
    const h1 = content.match(/^#\s+(.+)$/m);
    if (h1 && h1[1].trim().length <= 48) {
      title = h1[1].trim();
    }
  }

  return {
    title,
    content,
    format,
    fileName: file.name,
  };
}
