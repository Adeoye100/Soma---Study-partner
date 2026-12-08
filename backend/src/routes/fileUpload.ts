import { Router, Request, Response } from 'express';
import { asyncHandler } from '@/middleware/errorHandler';
import { AuthenticatedRequest, authMiddleware } from '@/middleware/auth';
import { SecureFileProcessor, FileProcessorConfig } from '@/services/file-processing';
import {
  dailyExamLimitService,
  STANDARD_MAX_MATERIALS,
  ADMIN_MAX_MATERIALS,
  STANDARD_MAX_FILE_SIZE_BYTES,
  ADMIN_MAX_FILE_SIZE_BYTES,
  STANDARD_MAX_FILE_SIZE_MB,
  ADMIN_MAX_FILE_SIZE_MB,
} from '@/services/dailyExamLimitService';
import multer from 'multer';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import config from '@/config';
import { logger } from '@/shared/utils/logger';

const MAX_MATERIALS_PER_UPLOAD = STANDARD_MAX_MATERIALS;

const router = Router();
// Require authentication on all dormant file-upload routes so mounting this router never opens anonymous paths.
router.use(authMiddleware);

const fileProcessorConfig: FileProcessorConfig = {
  maxFileSize: config.fileUpload.maxFileSize,
  uploadDirectory: config.fileUpload.uploadPath,
  tempDirectory: config.fileUpload.tempPath,
  quarantineDirectory: config.fileUpload.quarantinePath,
  enableMalwareScanning: config.fileUpload.malwareScanningEnabled,
  malwareScanEndpoint: config.fileUpload.malwareScanEndpoint,
  defaultLanguage: config.fileUpload.ocrLanguage,
  enableOcrEnhancement: config.fileUpload.ocrEnhancement,
  maxParsingTime: config.fileUpload.maxParsingTime,
  cleanupAfterProcessing: config.fileUpload.cleanupTempFiles
};

const fileProcessor = new SecureFileProcessor(fileProcessorConfig);

const storage = multer.memoryStorage();

const fileFilter = (req: any, file: any, cb: multer.FileFilterCallback) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const supportedExts = fileProcessor.getSupportedExtensions();
  
  if (supportedExts.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error(`File type ${ext} is not supported. Supported types: ${supportedExts.join(', ')}`));
  }
};

const standardUpload = multer({
  storage,
  limits: {
    fileSize: STANDARD_MAX_FILE_SIZE_BYTES,
    files: MAX_MATERIALS_PER_UPLOAD
  },
  fileFilter
});

const adminUpload = multer({
  storage,
  limits: {
    fileSize: ADMIN_MAX_FILE_SIZE_BYTES,
    files: ADMIN_MAX_MATERIALS,
  },
  fileFilter
});

const handleMultiUpload = (req: Request, res: Response, next: (err?: any) => void) => {
  const user = (req as AuthenticatedRequest).user;
  const isExempt = dailyExamLimitService.isExemptUser(user);
  const uploader = isExempt
    ? adminUpload.array('files', ADMIN_MAX_MATERIALS)
    : standardUpload.array('files', MAX_MATERIALS_PER_UPLOAD);
  const maxFiles = isExempt ? ADMIN_MAX_MATERIALS : MAX_MATERIALS_PER_UPLOAD;
  const maxMb = isExempt ? ADMIN_MAX_FILE_SIZE_MB : STANDARD_MAX_FILE_SIZE_MB;

  uploader(req, res, (err: any) => {
    if (!err) return next();
    logger.warn('[fileUpload/upload] Multi-file upload rejected', {
      code: err?.code,
      field: err?.field,
      message: err?.message,
      userId: user?.id,
      isExempt,
    });
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_COUNT') {
      res.status(400).json({
        error: 'Too many study materials',
        code: 'MAX_MATERIALS_EXCEEDED',
        message: `You can attach up to ${maxFiles} study materials at a time.`
      });
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({
        error: 'File too large',
        code: 'FILE_TOO_LARGE',
        message: `One of those files is larger than ${maxMb} MB. Please upload a smaller file.`
      });
      return;
    }
    res.status(400).json({
      error: 'Upload rejected',
      message: 'We could not accept one of those files. Please check the file type and try again.'
    });
  });
};

const handleSingleUpload = (req: Request, res: Response, next: (err?: any) => void) => {
  const user = (req as AuthenticatedRequest).user;
  const isExempt = dailyExamLimitService.isExemptUser(user);
  const activeUpload = isExempt ? adminUpload : standardUpload;
  const maxMb = isExempt ? ADMIN_MAX_FILE_SIZE_MB : STANDARD_MAX_FILE_SIZE_MB;

  activeUpload.single('file')(req, res, (err: any) => {
    if (!err) return next();
    logger.warn('[fileUpload/upload/single] Single upload rejected', {
      code: err?.code,
      message: err?.message,
      userId: user?.id,
      isExempt,
    });
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({
        error: 'File too large',
        code: 'FILE_TOO_LARGE',
        message: `That file is larger than ${maxMb} MB. Please upload a smaller file.`
      });
      return;
    }
    res.status(400).json({
      error: 'Upload rejected',
      message: 'We could not accept that file. Please check the file type and try again.'
    });
  });
};

router.post('/upload', handleMultiUpload, asyncHandler(async (req: Request, res: Response) => {
  const files = (req as any).files as any[];
  const userId = (req as any).user?.id;
  const correlationId = req.headers['x-correlation-id'] as string || uuidv4();

  if (!files || files.length === 0) {
    res.status(400).json({
      error: 'Missing files',
      message: 'Please choose at least one file to upload.',
      correlationId
    });
    return;
  }

  logger.info(`Processing ${files.length} file(s) for upload`, {
    correlationId,
    userId,
    fileCount: files.length
  });

  const results = [];
  const errors = [];

  for (const file of files) {
    const result = await fileProcessor.processUpload(
      file.buffer,
      file.originalname,
      userId,
      correlationId
    );

    if (result.success && result.file) {
      results.push({
        fileId: result.file.id,
        originalName: result.file.originalName,
        fileType: result.file.fileType,
        size: result.file.size,
        warnings: result.file.warnings,
        content: {
          text: result.file.parsedContent.text,
          sanitizedWarnings: result.file.parsedContent.sanitized.warnings,
          removedPatterns: result.file.parsedContent.sanitized.removedPatterns,
          metadata: result.file.parsedContent.metadata
        }
      });
    } else if (result.error) {
      errors.push({
        originalName: file.originalname,
        error: {
          code: result.error.code,
          message: result.error.message,
          stage: result.error.stage,
          recoverable: result.error.recoverable
        }
      });
    }
  }

  const response: any = {
    correlationId,
    timestamp: new Date().toISOString(),
    summary: {
      total: files.length,
      successful: results.length,
      failed: errors.length
    }
  };

  if (results.length > 0) {
    response.files = results;
  }

  if (errors.length > 0) {
    response.errors = errors;
  }

  if (results.length === 0 && errors.length > 0) {
    res.status(422).json({
      error: 'Processing Failed',
      message: 'None of the uploaded files could be processed',
      ...response
    });
    return;
  }

  logger.info('File upload processing completed', {
    correlationId,
    userId,
    successful: results.length,
    failed: errors.length
  });

  res.status(errors.length > 0 ? 207 : 201).json(response);
}));

router.post('/upload/single', handleSingleUpload, asyncHandler(async (req: Request, res: Response) => {
  const file = req.file;
  const userId = (req as AuthenticatedRequest).user?.id;
  const correlationId = req.headers['x-correlation-id'] as string || uuidv4();

  if (!file) {
    res.status(400).json({
      error: 'Bad Request',
      message: 'No file provided for upload',
      correlationId
    });
    return;
  }

  logger.info('Processing single file upload', {
    correlationId,
    userId,
    fileName: file.originalname,
    fileSize: file.size
  });

  const result = await fileProcessor.processUpload(
    file.buffer,
    file.originalname,
    userId,
    correlationId
  );

  if (!result.success) {
    res.status(result.error?.recoverable ? 422 : 400).json({
      error: result.error?.code || 'Processing Failed',
      message: result.error?.message || 'File processing failed',
      correlationId,
      details: result.error?.details
    });
    return;
  }

  res.status(201).json({
    correlationId,
    timestamp: new Date().toISOString(),
    file: {
      fileId: result.file?.id,
      originalName: result.file?.originalName,
      fileType: result.file?.fileType,
      size: result.file?.size,
      checksum: result.file?.checksum,
      warnings: result.file?.warnings,
      content: {
        text: result.file?.parsedContent.text,
        sanitizedWarnings: result.file?.parsedContent.sanitized.warnings,
        removedPatterns: result.file?.parsedContent.sanitized.removedPatterns,
        metadata: result.file?.parsedContent.metadata
      },
      processedAt: result.file?.processedAt,
      processingTime: result.file?.processingTime
    }
  });
}));

router.post('/process-base64', asyncHandler(async (req: Request, res: Response) => {
  const { fileName, content } = req.body;
  const userId = (req as AuthenticatedRequest).user?.id;
  const correlationId = req.headers['x-correlation-id'] as string || uuidv4();

  if (!fileName || !content) {
    res.status(400).json({
      error: 'Bad Request',
      message: 'Both fileName and content (base64) are required',
      correlationId
    });
    return;
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(content, 'base64');
  } catch (error) {
    res.status(400).json({
      error: 'Bad Request',
      message: 'Invalid base64 content',
      correlationId
    });
    return;
  }

  logger.info('Processing base64 file upload', {
    correlationId,
    userId,
    fileName,
    fileSize: buffer.length
  });

  const result = await fileProcessor.processUpload(buffer, fileName, userId, correlationId);

  if (!result.success) {
    res.status(result.error?.recoverable ? 422 : 400).json({
      error: result.error?.code || 'Processing Failed',
      message: result.error?.message || 'File processing failed',
      correlationId,
      details: result.error?.details
    });
    return;
  }

  res.status(201).json({
    correlationId,
    timestamp: new Date().toISOString(),
    file: {
      fileId: result.file?.id,
      originalName: result.file?.originalName,
      fileType: result.file?.fileType,
      size: result.file?.size,
      checksum: result.file?.checksum,
      warnings: result.file?.warnings,
      content: {
        text: result.file?.parsedContent.text,
        sanitizedWarnings: result.file?.parsedContent.sanitized.warnings,
        removedPatterns: result.file?.parsedContent.sanitized.removedPatterns,
        metadata: result.file?.parsedContent.metadata
      },
      processedAt: result.file?.processedAt,
      processingTime: result.file?.processingTime
    }
  });
}));

router.get('/supported-types', asyncHandler(async (req: Request, res: Response) => {
  res.json({
    supportedTypes: fileProcessor.getSupportedTypes(),
    supportedExtensions: fileProcessor.getSupportedExtensions().map(ext => ext.substring(1)),
    allowedMimeTypes: config.fileUpload.allowedMimeTypes,
    allowedExtensions: config.fileUpload.allowedExtensions,
    maxFileSize: fileProcessorConfig.maxFileSize,
    maxFileSizeFormatted: `${(fileProcessorConfig.maxFileSize / (1024 * 1024)).toFixed(1)} MB`
  });
}));

router.get('/logs', asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  if (!dailyExamLimitService.isExemptUser(user)) {
    res.status(403).json({
      error: 'Access denied',
      message: 'You do not have permission to view upload logs.',
    });
    return;
  }

  const limit = Math.min(parseInt(req.query.limit as string) || 100, 200);
  const logs = fileProcessor.getUploadLogs(limit);
  
  res.json({
    logs,
    count: logs.length
  });
}));

router.get('/health', asyncHandler(async (req: Request, res: Response) => {
  const health = {
    status: 'healthy',
    processor: 'active',
    supportedTypes: fileProcessor.getSupportedTypes().length,
    uptime: process.uptime()
  };
  
  res.json(health);
}));

export default router;
