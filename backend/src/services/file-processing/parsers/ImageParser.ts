import * as fs from 'fs';
import * as path from 'path';
import { TextSanitizer, SanitizedResult } from '../TextSanitizer';
import { config } from '@/config';
import { imagePreprocessor } from '../ImagePreprocessor';

export interface ParsedContent {
  text: string;
  sanitized: SanitizedResult;
  metadata: {
    fileName: string;
    parsedAt: string;
    format: string;
    language?: string;
    confidence?: number;
  };
}

export interface ParserError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const FORMAT_MAP: Record<string, string> = {
  '.jpg': 'JPEG',
  '.jpeg': 'JPEG',
  '.png': 'PNG',
  '.gif': 'GIF',
  '.webp': 'WEBP',
  '.bmp': 'BMP',
};

const modelCooldownUntil = new Map<string, number>();

export function clearVisionModelCooldowns(): void {
  modelCooldownUntil.clear();
}

interface VisionResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  error?: { message?: string };
}

export class ImageParser {
  private sanitizer: TextSanitizer;
  private apiKeys: string[];
  private models: string[];
  private currentKeyIndex = 0;

  constructor(
    apiKeys: string[] = config.geminiOcrKeys,
    models: string[] = config.geminiOcrModels,
  ) {
    this.sanitizer = new TextSanitizer();
    this.apiKeys = apiKeys.filter(Boolean);
    this.models = models.filter(Boolean);
  }

  async parse(
    filePath: string,
    options: { language?: string; enhance?: boolean } = {},
  ): Promise<ParsedContent> {
    try {
      const fileName = path.basename(filePath);
      const imageData = fs.readFileSync(filePath);
      return await this.parseBuffer(imageData, fileName, options);
    } catch (error) {
      throw new Error(
        `ImageParser failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  async parseBuffer(
    buffer: Buffer,
    fileName: string,
    options: { language?: string; enhance?: boolean } = {},
  ): Promise<ParsedContent> {
    try {
      const ext = path.extname(fileName).toLowerCase();
      const prepared = await imagePreprocessor.prepareForVision(buffer);
      const result = await this.extractTextViaVision(
        prepared.buffer,
        prepared.mimeType,
        options.language,
      );

      return this.buildResult(result.text, fileName, ext, result.confidence);
    } catch (error) {
      throw new Error(
        `ImageParser failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  private async extractTextViaVision(
    imageBuffer: Buffer,
    mimeType: string,
    language?: string,
  ): Promise<{ text: string; confidence: number }> {
    if (!this.apiKeys.length) {
      throw new Error('No Gemini OCR API keys configured. Set GEMINI_OCR_KEYS in backend/.env.');
    }
    if (!this.models.length) {
      throw new Error('No Gemini OCR models configured.');
    }

    const base64 = imageBuffer.toString('base64');
    const langHint = language ? ` The source language is ${language}.` : '';
    const prompt =
      'Transcribe only the readable educational content in this image. ' +
      'Preserve headings, subheadings, bullet points, formulas and equations using plain text or LaTeX, ' +
      'and keep table rows and columns understandable. Ignore reversed ink bleed-through from other pages, ' +
      'crossed-out words, margins, fingers, and unrelated photos on adjacent pages. ' +
      'Do not describe the image, add commentary, or invent missing text. ' +
      'Return an empty response when no readable text is present.' +
      langHint;

    const contents = [{
      role: 'user',
      parts: [
        { inlineData: { mimeType, data: base64 } },
        { text: prompt },
      ],
    }];

    return this.callGemini(contents);
  }

  private async callGemini(contents: unknown[]): Promise<{ text: string; confidence: number }> {
    let lastError: Error | null = null;
    const now = Date.now();
    let candidateModels = this.models.filter((model) => (modelCooldownUntil.get(model) ?? 0) <= now);
    if (!candidateModels.length) candidateModels = [...this.models];

    for (const model of candidateModels) {
      for (let attempt = 0; attempt < this.apiKeys.length; attempt++) {
        const keyIndex = this.currentKeyIndex % this.apiKeys.length;
        const apiKey = this.apiKeys[keyIndex];
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(30_000)
              : undefined,
            body: JSON.stringify({
              contents,
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 2048,
              },
            }),
          });

          const responseText = await response.text();
          let data: VisionResponse = {};
          try {
            data = responseText ? JSON.parse(responseText) as VisionResponse : {};
          } catch {
            data = {};
          }

          if (response.ok) {
            const text = (data.candidates?.[0]?.content?.parts || [])
              .map((part) => part.text || '')
              .join('')
              .trim();
            if (text) return { text, confidence: 0.93 };
            lastError = new Error(
              `Gemini OCR model "${model}" returned empty content (${data.candidates?.[0]?.finishReason || 'unknown'})`,
            );
            modelCooldownUntil.set(model, Date.now() + 30_000);
            break;
          }

          const errMsg = data.error?.message || responseText.slice(0, 240);
          lastError = new Error(
            `Gemini OCR ${response.status}: ${errMsg}`,
          );

          const isApiKeyError = response.status === 400 && /api[\s_-]*key/i.test(errMsg);
          if (isApiKeyError) {
            this.currentKeyIndex = (this.currentKeyIndex + 1) % this.apiKeys.length;
            continue;
          }

          if (response.status === 404 || response.status === 400) {
            modelCooldownUntil.set(model, Date.now() + 60 * 60 * 1000);
            break;
          }

          if (response.status === 401 || response.status === 403 || response.status === 402 || response.status === 429 || response.status >= 500) {
            this.currentKeyIndex = (this.currentKeyIndex + 1) % this.apiKeys.length;
            continue;
          }

          break;
        } catch (error) {
          lastError = error instanceof Error ? error : new Error('Gemini OCR request failed');
          this.currentKeyIndex = (this.currentKeyIndex + 1) % this.apiKeys.length;
        }
      }
    }

    throw lastError || new Error('Gemini OCR failed after model and key rotation');
  }

  private buildResult(
    text: string,
    fileName: string,
    ext: string,
    confidence: number,
  ): ParsedContent {
    const sanitized = this.sanitizer.sanitize(text);

    return {
      text: sanitized.text,
      sanitized,
      metadata: {
        fileName,
        parsedAt: new Date().toISOString(),
        format: FORMAT_MAP[ext] || 'UNKNOWN',
        confidence,
      },
    };
  }

  canParse(mimeType: string): boolean {
    return mimeType.startsWith('image/');
  }

  async validate(filePath: string): Promise<{ valid: boolean; error?: ParserError }> {
    try {
      const buffer = fs.readFileSync(filePath);
      if (buffer.length < 12) {
        return { valid: false, error: { code: 'INVALID_IMAGE_SIZE', message: 'File is too small to be a valid image', details: { size: buffer.length } } };
      }

      const ext = path.extname(filePath).toLowerCase();
      if (!MIME_MAP[ext]) {
        return { valid: false, error: { code: 'INVALID_IMAGE_FORMAT', message: `Unsupported image format: ${ext}`, details: { detected: ext } } };
      }

      if (this.detectFormatFromHeader(buffer) === 'unknown') {
        return { valid: false, error: { code: 'INVALID_IMAGE_HEADER', message: 'File does not have a valid image header' } };
      }

      return { valid: true };
    } catch (error) {
      return {
        valid: false,
        error: {
          code: 'IMAGE_VALIDATION_ERROR',
          message: error instanceof Error ? error.message : 'Failed to validate image',
          details: { filePath },
        },
      };
    }
  }

  private detectFormatFromHeader(buffer: Buffer): string {
    if (buffer.length < 4) return 'unknown';
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'PNG';
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'JPEG';
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return 'GIF';
    if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'BMP';
    if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) return 'WEBP';
    return 'unknown';
  }
}

export default ImageParser;
