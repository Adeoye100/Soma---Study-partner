import { getAuthToken } from '../services/authToken';
import { humanizeError } from './errorMessages';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

async function getAuthHeaders(explicitToken?: string | null): Promise<Record<string, string>> {
  const token = await getAuthToken(explicitToken);
  if (!token) {
    throw new Error('Please sign in again before uploading a file.');
  }
  return { Authorization: `Bearer ${token}` };
}

export interface DocumentReplicaSummary {
  id: string;
  compressedBytes: number;
  uncompressedBytes: number;
  sha256: string;
}

export interface DocumentExtractionMeta {
  text: string;
  method: string;
  confidence: number;
  pages: number;
  warnings: string[];
  processingTimeMs: number;
  replica?: DocumentReplicaSummary | null;
}

export async function extractDocumentWithMeta(
  file: File,
  token?: string | null,
): Promise<DocumentExtractionMeta> {
  const headers = await getAuthHeaders(token);
  const formData = new FormData();
  formData.append('file', file);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/documents/extract-text`, {
      method: 'POST',
      headers,
      body: formData,
    });
  } catch {
    throw new Error(humanizeError(null, 'network'));
  }

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const rawError = errBody.error || errBody.message || errBody.detail || '';
    throw new Error(humanizeError(rawError, 'file_upload'));
  }

  const data = await response.json();
  const extractedText =
    data?.data?.text ||
    data?.extractedText ||
    data?.text ||
    '';

  if (!extractedText || !String(extractedText).trim()) {
    throw new Error('We could not find any readable text in that file. Try another file or a clearer photo.');
  }

  const result = data?.data || data;
  const rawReplica = result?.replica;
  const replica: DocumentReplicaSummary | null =
    rawReplica && typeof rawReplica.id === 'string'
      ? {
          id: rawReplica.id,
          compressedBytes: Number(rawReplica.compressedBytes) || 0,
          uncompressedBytes: Number(rawReplica.uncompressedBytes) || 0,
          sha256: typeof rawReplica.sha256 === 'string' ? rawReplica.sha256 : '',
        }
      : null;

  return {
    text: String(extractedText),
    method: typeof result?.method === 'string' ? result.method : 'text-extraction',
    confidence: typeof result?.confidence === 'number' ? result.confidence : 1,
    pages: typeof result?.pages === 'number' ? result.pages : 1,
    warnings: Array.isArray(result?.warnings) ? result.warnings.filter((warning: unknown): warning is string => typeof warning === 'string') : [],
    processingTimeMs: typeof result?.processingTimeMs === 'number' ? result.processingTimeMs : 0,
    replica,
  };
}

export async function extractTextFromFile(file: File, token?: string | null): Promise<string> {
  const result = await extractDocumentWithMeta(file, token);
  return result.text;
}
