import { Router, Request, Response } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '@/middleware/errorHandler';
import { authMiddleware } from '@/middleware/auth';
import { freeOcrService, ExtractionResult } from '@/services/file-processing/FreeOcrService';
import { FileSecurityValidator, createFileValidationConfig } from '@/services/file-processing/FileSecurityValidator';
import { logger } from '@/shared/utils/logger';

const router = Router();

// File upload rate limiter: max 40 uploads per hour per user/IP
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 40,
  message: { error: 'You have uploaded several files in a short time. Wait a bit and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const MAX_UPLOAD_SIZE_BYTES = 15 * 1024 * 1024; // 15MB limit (aligned with frontend)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const allowed = ['pdf', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp'];
    const ext = file.originalname.split('.').pop()?.toLowerCase();
    if (allowed.includes(ext ?? '')) {
      cb(null, true);
    } else if (ext === 'pptx' || ext === 'ppt') {
      cb(new Error('PowerPoint uploads are temporarily paused. Save your slides as a PDF, or upload a Word doc, text file, or image instead.'));
    } else {
      cb(new Error('We cannot read this file type yet. Please upload a PDF, Word doc, text file, or image (PNG, JPG, or WEBP).'));
    }
  }
});

const validator = new FileSecurityValidator(createFileValidationConfig(MAX_UPLOAD_SIZE_BYTES, false));

const handleSingleUpload = (req: Request, res: Response, next: (err?: any) => void) => {
  upload.single('file')(req, res, (err: any) => {
    if (!err) return next();
    logger.warn('[documents/extract-text] Upload rejected', {
      code: err?.code,
      field: err?.field,
      message: err?.message,
      userId: (req as any).user?.id,
      ip: req.ip,
    });
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        error: 'That file is larger than 15 MB. Please upload a smaller file.',
        code: 'FILE_TOO_LARGE',
      });
    }
    return res.status(400).json({
      success: false,
      error: err.message || 'We could not accept that file. Please choose another one.',
      code: 'UPLOAD_REJECTED',
    });
  });
};

/**
 * @route   POST /api/documents/extract-text
 * @desc    Extract text from uploaded file securely
 * @access  Private
 */
router.post(
  '/extract-text',
  authMiddleware,
  uploadLimiter,
  handleSingleUpload,
  asyncHandler(async (req: Request, res: Response): Promise<any> => {
    const processingStartTime = Date.now();
    
    try {
      const file = (req as any).file;
      const userId = (req as any).user?.id;

      if (!file || !file.buffer) {
        logger.warn('[documents/extract-text] Empty file upload received', { userId, ip: req.ip });
        return res.status(400).json({ 
          success: false, 
          error: 'No file was uploaded, or the file is empty. Please choose a file and try again.' 
        });
      }

      // Security check: validate magic bytes, MIME type, and size
      const validation = await validator.validateBuffer(file.buffer, file.originalname, userId);
      if (!validation.valid) {
        logger.warn('[documents/extract-text] Security validation failed', {
          fileName: file.originalname,
          error: validation.error,
          userId
        });
        return res.status(400).json({
          success: false,
          error: validation.error?.message || 'Invalid or unsupported file format',
          code: validation.error?.code || 'VALIDATION_FAILED'
        });
      }

      logger.info(`[documents] Processing verified file: ${file.originalname}`, {
        mimeType: validation.metadata?.detectedMimeType || file.mimetype,
        size: file.size,
        userId
      });

      // Extract text using robust multi-step extraction ladder
      const extractionResult: ExtractionResult = await freeOcrService.extractText(
        file.buffer,
        file.originalname,
        validation.metadata?.detectedMimeType || file.mimetype
      );

      const processingTime = Date.now() - processingStartTime;

      return res.status(200).json({
        success: true,
        extractedText: extractionResult.text,
        data: {
          text: extractionResult.text,
          fileName: file.originalname,
          fileSize: file.size,
          method: extractionResult.method,
          confidence: extractionResult.confidence,
          pages: extractionResult.pages,
          warnings: extractionResult.warnings || [],
          processingTimeMs: processingTime
        }
      });

    } catch (err: any) {
      const processingTime = Date.now() - processingStartTime;
      logger.error('[documents/extract-text] Extraction error:', {
        error: err.message,
        stack: err.stack,
        processingTimeMs: processingTime
      });

      const statusCode = Number(err?.statusCode) || 500;
      const isKnownOperationalError = statusCode >= 400 && statusCode < 600 && err?.code;
      const message = isKnownOperationalError
        ? err.message
        : 'We could not read that file. Make sure it opens cleanly on your device, or try a different copy.';

      // Send a clear, sanitized operational error message to the browser.
      return res.status(statusCode).json({
        success: false,
        error: message,
        code: isKnownOperationalError ? err.code : 'EXTRACTION_ERROR'
      });
    }
  })
);

/**
 * @route   GET /api/documents/health
 * @desc    Health check
 * @access  Public
 */
router.get('/health', async (_req: Request, res: Response) => {
  const capabilities = await freeOcrService.getCapabilities();
  return res.status(200).json({
    success: true,
    service: 'document-extraction',
    status: 'healthy',
    processors: ['pdf-parse', 'mammoth-docx', 'plain-text', 'gemini-vision-ocr', 'tesseract-ocr'],
    capabilities,
  });
});

export default router;
