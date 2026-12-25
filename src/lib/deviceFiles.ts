import type { VaultFile, VaultFileKind } from '../types/lumen';

const MAX_BINARY_BYTES = 4.5 * 1024 * 1024;
const MAX_TEXT_CHARS = 40_000;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'csv',
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'html',
  'css',
  'xml',
  'log',
  'yaml',
  'yml',
  'ini',
  'env',
  'sh',
  'sql',
]);

function makeFileId(): string {
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function classifyFile(file: File): VaultFileKind | null {
  const type = (file.type || '').toLowerCase();
  const ext = getExtension(file.name);

  if (type.startsWith('image/')) return 'image';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) return 'audio';
  if (type.startsWith('text/') || type === 'application/json' || type === 'application/xml' || TEXT_EXTENSIONS.has(ext)) {
    return 'text';
  }
  return null;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function inferMimeType(file: File, kind: VaultFileKind): string {
  if (file.type) return file.type.toLowerCase();
  const ext = getExtension(file.name);
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'text') return ext === 'json' ? 'application/json' : 'text/plain';
  if (kind === 'audio') {
    if (ext === 'mp3') return 'audio/mpeg';
    if (ext === 'wav') return 'audio/wav';
    if (ext === 'm4a') return 'audio/mp4';
    return 'audio/mpeg';
  }
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

async function compressImageToBase64(file: File): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = previewUrl;
    });

    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const base64 = await readAsBase64(file);
      return { base64, mimeType: inferMimeType(file, 'image'), previewUrl };
    }
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    const comma = dataUrl.indexOf(',');
    return {
      base64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
      mimeType: 'image/jpeg',
      previewUrl,
    };
  } catch {
    const base64 = await readAsBase64(file);
    return { base64, mimeType: inferMimeType(file, 'image'), previewUrl };
  }
}

export async function ingestDeviceFiles(
  list: FileList | File[]
): Promise<{ accepted: VaultFile[]; rejected: string[] }> {
  const files = Array.from(list);
  const accepted: VaultFile[] = [];
  const rejected: string[] = [];

  for (const file of files) {
    const kind = classifyFile(file);
    if (!kind) {
      rejected.push(`${file.name} (unsupported file type)`);
      continue;
    }

    if (kind !== 'text' && kind !== 'image' && file.size > MAX_BINARY_BYTES) {
      rejected.push(`${file.name} (exceeds 4.5 MB limit)`);
      continue;
    }

    try {
      const mimeType = inferMimeType(file, kind);
      if (kind === 'text') {
        const rawText = await file.text();
        accepted.push({
          id: makeFileId(),
          name: file.name,
          size: file.size,
          mimeType,
          kind,
          textContent: rawText.slice(0, MAX_TEXT_CHARS),
          attached: true,
          addedAt: Date.now(),
        });
      } else if (kind === 'image') {
        const compressed = await compressImageToBase64(file);
        accepted.push({
          id: makeFileId(),
          name: file.name,
          size: file.size,
          mimeType: compressed.mimeType,
          kind,
          dataBase64: compressed.base64,
          previewUrl: compressed.previewUrl,
          attached: true,
          addedAt: Date.now(),
        });
      } else {
        const dataBase64 = await readAsBase64(file);
        accepted.push({
          id: makeFileId(),
          name: file.name,
          size: file.size,
          mimeType,
          kind,
          dataBase64,
          attached: true,
          addedAt: Date.now(),
        });
      }
    } catch {
      rejected.push(`${file.name} (read error)`);
    }
  }

  return { accepted, rejected };
}
