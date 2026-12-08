/**
 * Canonical backend API origin helper for the frontend.
 *
 * - In production (Vercel), set `VITE_API_URL=https://<your-backend-domain>` so all API
 *   requests (including 50 MB / 100 MB uploads) go directly to the backend container.
 * - In local development and unit tests, `VITE_API_URL` is unset, so requests stay relative
 *   (`/api/...`) and flow through Vite's dev proxy or Vitest fetch mocks.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}
