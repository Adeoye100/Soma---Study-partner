import { getAuthToken } from '../services/authToken';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

async function getAuthHeaders(explicitToken?: string | null): Promise<Record<string, string>> {
  const token = await getAuthToken(explicitToken);
  if (!token) {
    throw new Error('Authentication required. Please sign in again.');
  }
  return { Authorization: `Bearer ${token}` };
}

export async function extractTextFromFile(file: File, token?: string | null): Promise<string> {
  const headers = await getAuthHeaders(token);
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_BASE_URL}/api/documents/extract-text`, {
    method: 'POST',
    headers,
    body: formData,
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(
      errBody.error ||
      errBody.message ||
      errBody.detail ||
      `File extraction failed (${response.status})`
    );
  }

  const data = await response.json();
  const extractedText =
    data?.data?.text ||
    data?.extractedText ||
    data?.text ||
    '';

  if (!extractedText || !String(extractedText).trim()) {
    throw new Error('No readable text could be extracted from this file.');
  }

  return String(extractedText);
}
