import mammoth from 'mammoth';
import fs from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';
import xml2js from 'xml2js';
import { createWorker, Worker } from 'tesseract.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '@/shared/utils/logger';
import { TextSanitizer } from './TextSanitizer';
import { ImageParser } from './parsers/ImageParser';
import { imagePreprocessor } from './ImagePreprocessor';
import { config } from '@/config';

const execFileAsync = promisify(execFile);
const pdfParse = require('pdf-parse');

export interface ExtractionResult {
  text: string;
  confidence: number;
  pages: number;
  method: string;
  processingTimeMs: number;
  warnings?: string[];
}

export class OcrOperationalError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 422,
    public readonly code = 'OCR_OPERATIONAL_ERROR',
  ) {
    super(message);
    this.name = 'OcrOperationalError';
  }
}

interface ImageOcrResult {
  text: string;
  confidence: number;
}

const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB expansion budget
const MAX_ZIP_EXPANSION_RATIO = 100;

export class FreeOcrService {
  private sanitizer: TextSanitizer;
  private imageParser: ImageParser;
  private tesseractWorker: Worker | null = null;
  private workerInitPromise: Promise<Worker> | null = null;
  private activeOcrJobs = 0;
  private maxConcurrentOcr = 2;
  private maxOcrQueueSize: number;
  private ocrQueue: Array<() => void> = [];

  constructor(options?: { maxConcurrentOcr?: number; maxOcrQueueSize?: number }) {
    this.sanitizer = new TextSanitizer();
    this.imageParser = new ImageParser();
    this.maxConcurrentOcr = options?.maxConcurrentOcr ?? 2;
    this.maxOcrQueueSize = options?.maxOcrQueueSize ?? 10;
  }

  /**
   * Acquire an OCR semaphore slot with a bounded wait queue to prevent memory exhaustion.
   */
  private async acquireOcrSlot(): Promise<void> {
    if (this.activeOcrJobs < this.maxConcurrentOcr) {
      this.activeOcrJobs++;
      return;
    }
    if (this.ocrQueue.length >= this.maxOcrQueueSize) {
      logger.warn('[FreeOcrService] OCR queue saturated, rejecting request', {
        activeOcrJobs: this.activeOcrJobs,
        queueLength: this.ocrQueue.length,
        maxOcrQueueSize: this.maxOcrQueueSize,
      });
      throw new OcrOperationalError(
        'Our document scanner is busy right now. Wait a moment and try again.',
        503,
        'OCR_QUEUE_FULL'
      );
    }
    await new Promise<void>(resolve => {
      this.ocrQueue.push(resolve);
    });
    this.activeOcrJobs++;
  }

  /**
   * Validate OOXML / ZIP archives against ZIP bombs, path traversal, and embedded macros
   * before extracting XML entries.
   */
  async validateZipArchiveBudget(zip: JSZip, compressedByteLength: number): Promise<void> {
    const entries = Object.values(zip.files);
    if (entries.length > MAX_ZIP_ENTRIES) {
      logger.warn('[FreeOcrService] Archive entry count exceeded budget', {
        entryCount: entries.length,
        maxEntries: MAX_ZIP_ENTRIES,
      });
      throw new OcrOperationalError(
        'That document could not be opened safely. Try saving a clean copy and uploading it again.',
        400,
        'ARCHIVE_LIMIT_EXCEEDED'
      );
    }

    let totalUncompressed = 0;
    for (const entry of entries) {
      const normalized = entry.name.replace(/\\/g, '/');
      if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
        logger.warn('[FreeOcrService] Archive path traversal entry rejected', { entry: entry.name });
        throw new OcrOperationalError(
          'That document could not be opened safely. Try saving a clean copy and uploading it again.',
          400,
          'ARCHIVE_UNSAFE_PATH'
        );
      }

      if (/vbaProject\.bin$/i.test(normalized)) {
        logger.warn('[FreeOcrService] Macro-enabled archive rejected', { entry: entry.name });
        throw new OcrOperationalError(
          'Documents with embedded macros are not allowed. Save a copy without macros and try again.',
          400,
          'ARCHIVE_MACRO_BLOCKED'
        );
      }

      if (entry.dir) continue;

      const reportedSize = Number((entry as any)._data?.uncompressedSize);
      const entrySize =
        Number.isFinite(reportedSize) && reportedSize >= 0
          ? reportedSize
          : (await entry.async('uint8array')).byteLength;

      totalUncompressed += entrySize;
      if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
        logger.warn('[FreeOcrService] Archive uncompressed size exceeded budget', {
          totalUncompressed,
          maxBytes: MAX_ZIP_UNCOMPRESSED_BYTES,
        });
        throw new OcrOperationalError(
          'That document expands beyond our safe size limit. Try splitting it into smaller files.',
          400,
          'ARCHIVE_LIMIT_EXCEEDED'
        );
      }
    }

    const ratioBase = Math.max(compressedByteLength, 1024);
    if (totalUncompressed > 1024 * 1024 && totalUncompressed / ratioBase > MAX_ZIP_EXPANSION_RATIO) {
      logger.warn('[FreeOcrService] Archive compression ratio exceeded budget (possible ZIP bomb)', {
        totalUncompressed,
        compressedByteLength,
        ratio: totalUncompressed / ratioBase,
      });
      throw new OcrOperationalError(
        'That document could not be opened safely. Try saving a clean copy and uploading it again.',
        400,
        'ARCHIVE_BOMB_DETECTED'
      );
    }
  }

  /**
   * Release an OCR semaphore slot
   */
  private releaseOcrSlot(): void {
    this.activeOcrJobs--;
    if (this.ocrQueue.length > 0) {
      const next = this.ocrQueue.shift();
      if (next) next();
    }
  }

  /**
   * Get or initialize single reused Tesseract.js worker
   */
  private async getWorker(): Promise<Worker> {
    if (this.tesseractWorker) return this.tesseractWorker;

    if (!this.workerInitPromise) {
      const initialization = (async () => {
        logger.info('[FreeOcrService] Initializing reusable Tesseract worker');
        const worker = await createWorker('eng');
        this.tesseractWorker = worker;
        return worker;
      })();
      this.workerInitPromise = initialization;

      try {
        return await initialization;
      } catch (error) {
        this.workerInitPromise = null;
        this.tesseractWorker = null;
        throw error;
      }
    }

    return this.workerInitPromise;
  }

  /**
   * Step 1.1: Plain text / Markdown (handles UTF-8 BOM and UTF-16 LE/BE BOM)
   */
  async extractTextFromPlainText(buffer: Buffer): Promise<ExtractionResult> {
    const startTime = Date.now();
    let text: string;
    if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
      text = buffer.subarray(2).toString('utf16le');
    } else if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
      const swapped = Buffer.from(buffer.subarray(2));
      swapped.swap16();
      text = swapped.toString('utf16le');
    } else {
      text = buffer.toString('utf-8').replace(/^\uFEFF/, '');
    }
    const sanitized = this.sanitizer.sanitize(text);

    return {
      text: sanitized.text,
      confidence: 1.0,
      pages: 1,
      method: 'plain-text',
      processingTimeMs: Date.now() - startTime,
      warnings: sanitized.warnings
    };
  }

  /**
   * Step 1.2: DOCX extraction via Mammoth with JSZip XML fallback (for tables/textboxes)
   */
  async extractTextFromDocx(buffer: Buffer): Promise<ExtractionResult> {
    const startTime = Date.now();
    const warnings: string[] = [];
    let rawText = '';
    let method = 'mammoth-docx';

    // Always enforce ZIP archive expansion budget BEFORE invoking mammoth or XML parsers
    const zip = await JSZip.loadAsync(buffer);
    await this.validateZipArchiveBudget(zip, buffer.length);

    try {
      const result = await mammoth.extractRawText({ buffer });
      rawText = (result.value || '').trim();
      warnings.push(...result.messages.map(m => m.message));
    } catch (err: any) {
      logger.warn('[FreeOcrService] Mammoth DOCX extraction failed, falling back to XML parser', {
        error: err?.message
      });
    }

    // Fallback to direct word/document.xml <w:t> extraction when mammoth returns empty or fails
    if (!rawText) {
      const docXmlFile = zip.files['word/document.xml'];
      if (!docXmlFile) {
        throw new Error('Invalid DOCX archive: missing word/document.xml');
      }
      const xml = await docXmlFile.async('string');
      const parser = new xml2js.Parser();
      const parsed = await parser.parseStringPromise(xml);
      const chunks: string[] = [];

      const collectText = (node: any) => {
        if (!node) return;
        if (typeof node === 'string') {
          chunks.push(node);
          return;
        }
        if (Array.isArray(node)) {
          node.forEach(collectText);
          return;
        }
        if (typeof node === 'object') {
          for (const key of Object.keys(node)) {
            if (key === 'w:t' || key === 't') {
              const val = node[key];
              if (Array.isArray(val)) {
                val.forEach((v: any) => {
                  if (typeof v === 'string') chunks.push(v);
                  else if (v && typeof v._ === 'string') chunks.push(v._);
                });
              } else if (typeof val === 'string') {
                chunks.push(val);
              }
            } else {
              collectText(node[key]);
            }
          }
        }
      };

      collectText(parsed);
      rawText = chunks.join(' ').replace(/\s+/g, ' ').trim();
      method = 'docx-zip-xml';
    }

    const sanitized = this.sanitizer.sanitize(rawText);

    return {
      text: sanitized.text,
      confidence: method === 'mammoth-docx' ? 0.99 : 0.95,
      pages: 1,
      method,
      processingTimeMs: Date.now() - startTime,
      warnings: [...sanitized.warnings, ...warnings]
    };
  }

  /**
   * Step 1.3: PPTX extraction by reading slide XML archives
   */
  async extractTextFromPptx(buffer: Buffer): Promise<ExtractionResult> {
    const startTime = Date.now();
    const zip = await JSZip.loadAsync(buffer);
    await this.validateZipArchiveBudget(zip, buffer.length);
    const parser = new xml2js.Parser();
    const slideTexts: string[] = [];

    // Find all slide XML files
    const slideFiles = Object.keys(zip.files).filter(name =>
      /^ppt\/slides\/slide\d+\.xml$/i.test(name)
    );

    // Sort slides in natural order
    slideFiles.sort((a, b) => {
      const numA = parseInt(a.match(/\d+/)?.[0] || '0', 10);
      const numB = parseInt(b.match(/\d+/)?.[0] || '0', 10);
      return numA - numB;
    });

    for (const slidePath of slideFiles) {
      const slideXml = await zip.files[slidePath].async('string');
      try {
        const parsed = await parser.parseStringPromise(slideXml);
        const extracted: string[] = [];

        // Traverse XML object and collect all text nodes (a:t)
        const findTextNodes = (node: any) => {
          if (!node) return;
          if (typeof node === 'string') {
            extracted.push(node);
            return;
          }
          if (Array.isArray(node)) {
            node.forEach(findTextNodes);
            return;
          }
          if (typeof node === 'object') {
            for (const key of Object.keys(node)) {
              if (key === 'a:t' || key === 't') {
                const textVal = node[key];
                if (Array.isArray(textVal)) {
                  extracted.push(...textVal.filter((t: any) => typeof t === 'string'));
                } else if (typeof textVal === 'string') {
                  extracted.push(textVal);
                }
              } else {
                findTextNodes(node[key]);
              }
            }
          }
        };

        findTextNodes(parsed);
        const slideCombined = extracted.join(' ').trim();
        if (slideCombined) {
          slideTexts.push(slideCombined);
        }
      } catch (err) {
        logger.warn(`[FreeOcrService] Could not parse slide XML: ${slidePath}`);
      }
    }

    const fullText = slideTexts.join('\n\n--- Slide ---\n\n');
    const sanitized = this.sanitizer.sanitize(fullText);

    return {
      text: sanitized.text,
      confidence: 0.98,
      pages: Math.max(1, slideFiles.length),
      method: 'pptx-zip-xml',
      processingTimeMs: Date.now() - startTime,
      warnings: sanitized.warnings
    };
  }

  /**
   * Step 1.4: Digital PDF extraction
   */
  async extractTextFromPdf(buffer: Buffer): Promise<ExtractionResult> {
    const startTime = Date.now();
    let rawText = '';
    let pageCount = 1;

    try {
      if (typeof pdfParse?.PDFParse === 'function') {
        // pdf-parse v2 API
        const parser = new pdfParse.PDFParse({ data: buffer });
        try {
          const result = await parser.getText({ first: 20, pageJoiner: '' });
          rawText = typeof result?.text === 'string' ? result.text.trim() : '';
          pageCount = Number(result?.total) || Number(result?.pages?.length) || 1;
        } finally {
          if (typeof parser.destroy === 'function') {
            await parser.destroy().catch(() => {});
          }
        }
      } else if (typeof pdfParse === 'function') {
        // pdf-parse v1 fallback API
        const data = await pdfParse(buffer, { max: 20 });
        rawText = data?.text ? data.text.trim() : '';
        pageCount = data?.numpages || 1;
      } else {
        throw new Error('pdf-parse module did not export PDFParse class or callable function');
      }
    } catch (err: any) {
      logger.warn('[FreeOcrService] Digital PDF parsing failed, trying OCR fallback', { error: err.message });
      return this.extractScannedPdfWithOcr(buffer, 1);
    }

    // Scan detection: if extracted text has fewer than 50 non-whitespace characters, use page OCR.
    if (rawText.replace(/\s+/g, '').length < 50) {
      logger.info('[FreeOcrService] PDF text content < 50 characters, triggering scanned PDF OCR pipeline');
      return this.extractScannedPdfWithOcr(buffer, pageCount);
    }

    const sanitized = this.sanitizer.sanitize(rawText);
    return {
      text: sanitized.text,
      confidence: 0.95,
      pages: pageCount,
      method: 'pdf-parse-digital',
      processingTimeMs: Date.now() - startTime,
      warnings: sanitized.warnings
    };
  }

  /**
   * Step 2.1: Scanned PDF OCR (using poppler pdftoppm or Tesseract)
   */
  private async extractScannedPdfWithOcr(buffer: Buffer, estimatedPages = 1): Promise<ExtractionResult> {
    const startTime = Date.now();
    await this.acquireOcrSlot();

    const tempId = uuidv4();
    const tempDir = '/tmp';
    const tempPdfPath = path.join(tempDir, `scan_${tempId}.pdf`);
    const outputPrefix = path.join(tempDir, `page_${tempId}`);
    const maxPages = Math.max(1, config.maxOcrPdfPages);
    let convertedImages: string[] = [];
    const warnings: string[] = [];

    try {
      await fs.writeFile(tempPdfPath, buffer);

      try {
        await execFileAsync('pdftoppm', [
          '-jpeg',
          '-r',
          '120',
          '-f',
          '1',
          '-l',
          String(maxPages),
          tempPdfPath,
          outputPrefix,
        ], { timeout: 60_000 });
        const files = await fs.readdir(tempDir);
        convertedImages = files
          .filter(f => f.startsWith(`page_${tempId}`) && /\.(?:jpe?g|png)$/i.test(f))
          .sort((a, b) => {
            const numA = parseInt(a.match(/(\d+)\.(?:jpe?g|png)$/i)?.[1] || '0', 10);
            const numB = parseInt(b.match(/(\d+)\.(?:jpe?g|png)$/i)?.[1] || '0', 10);
            return numA - numB;
          })
          .map(f => path.join(tempDir, f));
      } catch (ppmErr: any) {
        logger.error('[FreeOcrService] pdftoppm failed for scanned PDF', { error: ppmErr?.message });
        throw new OcrOperationalError(
          'We cannot read that scanned PDF right now. Upload the pages as PNG or JPG photos instead.',
          503,
          'PDF_RENDER_UNAVAILABLE',
        );
      }

      if (!convertedImages.length) {
        throw new OcrOperationalError(
          'We could not open the pages in that PDF. Try saving the pages as PNG or JPG images and uploading them.',
          422,
          'PDF_RENDER_EMPTY',
        );
      }

      if (estimatedPages > maxPages) {
        warnings.push(`Only the first ${maxPages} PDF pages were processed to keep OCR time bounded.`);
      }

      const ocrPageTexts: string[] = [];
      const confidences: number[] = [];
      const methods = new Set<string>();

      for (const imgPath of convertedImages) {
        const imgBuffer = await fs.readFile(imgPath);
        let pageText = '';

        try {
          const visionResult = await this.imageParser.parseBuffer(imgBuffer, path.basename(imgPath));
          pageText = visionResult.text.trim();
          if (pageText.replace(/\s+/g, '').length >= 10) {
            methods.add('vision');
            confidences.push(visionResult.metadata.confidence ?? 0.93);
          } else {
            warnings.push(`Vision OCR returned little text for ${path.basename(imgPath)}; Tesseract was used.`);
          }
        } catch (visionError: any) {
          warnings.push(`Vision OCR failed for ${path.basename(imgPath)}; Tesseract fallback was used.`);
          logger.warn('[FreeOcrService] Vision OCR failed for scanned PDF page', {
            page: path.basename(imgPath),
            error: visionError?.message,
          });
        }

        if (pageText.replace(/\s+/g, '').length < 10) {
          const tesseractResult = await this.performImageOcr(imgBuffer);
          pageText = tesseractResult.text.trim();
          methods.add('tesseract');
          confidences.push(tesseractResult.confidence);
        }

        if (pageText.replace(/\s+/g, '').length >= 10) {
          ocrPageTexts.push(pageText);
        } else {
          warnings.push(`No readable text was detected on ${path.basename(imgPath)}.`);
        }
      }

      const combinedText = ocrPageTexts.join('\n\n--- Page ---\n\n');
      const sanitized = this.sanitizer.sanitize(combinedText);
      if (sanitized.text.replace(/\s+/g, '').length < 10) {
        throw new OcrOperationalError(
          'We could not find readable text in that scanned PDF. Try a clearer scan or sharper page photos.',
          422,
          'LOW_TEXT_YIELD',
        );
      }

      return {
        text: sanitized.text,
        confidence: confidences.length ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length : 0,
        pages: convertedImages.length,
        method: methods.size > 1 ? 'vision-tesseract-scanned-pdf' : `${Array.from(methods)[0] || 'tesseract'}-scanned-pdf`,
        processingTimeMs: Date.now() - startTime,
        warnings: [...sanitized.warnings, ...warnings]
      };
    } finally {
      const temporaryImages = new Set(convertedImages);
      try {
        const files = await fs.readdir(tempDir);
        files
          .filter(f => f.startsWith(`page_${tempId}`) && f.endsWith('.png'))
          .forEach(f => temporaryImages.add(path.join(tempDir, f)));
      } catch {
        // Best-effort cleanup; the PDF and known page files are still removed below.
      }
      await Promise.all(Array.from(temporaryImages).map((imgPath) => fs.unlink(imgPath).catch(() => {})));
      await fs.unlink(tempPdfPath).catch(() => {});
      this.releaseOcrSlot();
    }
  }

  /**
   * Step 2.2: Image OCR — prefers Gemini multimodal vision,
   * falls back to Tesseract if the vision endpoint is unavailable or fails.
   */
  async extractTextFromImage(buffer: Buffer, originalName?: string): Promise<ExtractionResult> {
    const startTime = Date.now();
    const fileName = originalName || `image_${uuidv4()}.png`;

    // Primary: Gemini vision using the dedicated rotating OCR keys.
    try {
      logger.info('[FreeOcrService] Attempting multimodal vision OCR', { fileName });
      const parsed = await this.imageParser.parseBuffer(buffer, fileName);
      const text = parsed.text || '';

      if (text.replace(/\s+/g, '').length >= 10) {
        return {
          text,
          confidence: parsed.metadata.confidence ?? 0.93,
          pages: 1,
          method: 'gemini-vision-ocr',
          processingTimeMs: Date.now() - startTime,
          warnings: parsed.sanitized.warnings
        };
      }

      logger.info('[FreeOcrService] Vision OCR returned insufficient text, falling back to Tesseract', { fileName, textLength: text.length });
    } catch (visionError: any) {
      logger.warn('[FreeOcrService] Multimodal vision OCR failed, falling back to Tesseract', {
        fileName,
        error: visionError.message
      });
    }

    // Fallback: Tesseract OCR
    await this.acquireOcrSlot();
    try {
      const ocrResult = await this.performImageOcr(buffer);
      const sanitized = this.sanitizer.sanitize(ocrResult.text);
      if (sanitized.text.replace(/\s+/g, '').length < 10) {
        throw new OcrOperationalError(
          'We could not read any text in that image. Try a brighter, sharper photo.',
          422,
          'LOW_TEXT_YIELD',
        );
      }

      const warnings = [...sanitized.warnings];
      if (ocrResult.confidence < 0.7) {
        warnings.push('OCR confidence is low. Review the extracted text before launching an exam.');
      }

      return {
        text: sanitized.text,
        confidence: ocrResult.confidence,
        pages: 1,
        method: 'tesseract-ocr-fallback',
        processingTimeMs: Date.now() - startTime,
        warnings
      };
    } finally {
      this.releaseOcrSlot();
    }
  }

  /**
   * Execute OCR with the shared Tesseract.js worker and preserve its confidence.
   */
  private async performImageOcr(buffer: Buffer): Promise<ImageOcrResult> {
    const prepared = await imagePreprocessor.prepareForTesseract(buffer);
    const worker = await this.getWorker();
    const ret = await worker.recognize(prepared);
    const rawConfidence = Number(ret.data.confidence ?? 0);

    return {
      text: ret.data.text || '',
      confidence: Math.min(1, Math.max(0, rawConfidence / 100)),
    };
  }

  async getCapabilities(): Promise<Record<string, boolean>> {
    let pdftoppmAvailable = false;
    try {
      await execFileAsync('pdftoppm', ['-v'], { timeout: 5_000 });
      pdftoppmAvailable = true;
    } catch {
      pdftoppmAvailable = false;
    }

    return {
      'vision-ocr': config.geminiOcrKeys.length > 0,
      'tesseract-ocr': true,
      'pdftoppm-available': pdftoppmAvailable,
      'sharp-preprocessor': true,
    };
  }

  /**
   * Main router for extraction
   */
  async extractText(buffer: Buffer, originalName: string, mimeType: string): Promise<ExtractionResult> {
    const ext = path.extname(originalName).toLowerCase().replace(/^\./, '');
    logger.info('[FreeOcrService] Routing extraction', { originalName, ext, mimeType, size: buffer.length });

    // 1. Plain text / Markdown
    if (ext === 'txt' || ext === 'md' || mimeType.includes('text/')) {
      return this.extractTextFromPlainText(buffer);
    }

    // 2. Word (.docx only)
    if (ext === 'docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      return this.extractTextFromDocx(buffer);
    }

    // 3. PowerPoint (.pptx only)
    if (ext === 'pptx' || mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
      return this.extractTextFromPptx(buffer);
    }

    // 4. PDF (digital or scanned with automatic detection)
    if (ext === 'pdf' || mimeType === 'application/pdf') {
      return this.extractTextFromPdf(buffer);
    }

    // 5. Images (png, jpg, jpeg, webp)
    if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || mimeType.startsWith('image/')) {
      return this.extractTextFromImage(buffer, originalName);
    }

    throw new Error(`Unsupported file type: .${ext}. Allowed types: pdf, docx, pptx, txt, md, png, jpg, webp.`);
  }
}

export const freeOcrService = new FreeOcrService();
