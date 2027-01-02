const rawDocsBase =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_DOCS_URL === 'string'
    ? import.meta.env.VITE_DOCS_URL.trim()
    : '';

export const SOMMA_DOCS_BASE_URL = (rawDocsBase || 'https://docs.sommastudy.com.ng').replace(/\/+$/, '');

export const SOMMA_LEGAL_LINKS = {
  home: SOMMA_DOCS_BASE_URL,
  privacy: `${SOMMA_DOCS_BASE_URL}/#section-privacy`,
  terms: `${SOMMA_DOCS_BASE_URL}/#section-terms`,
  refund: `${SOMMA_DOCS_BASE_URL}/#section-refund`,
  cookies: `${SOMMA_DOCS_BASE_URL}/#section-cookies`,
  eula: `${SOMMA_DOCS_BASE_URL}/#section-eula`,
  changelog: `${SOMMA_DOCS_BASE_URL}/#section-changelog`,
} as const;
