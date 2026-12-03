import sharp from 'sharp';

export interface PreparedVisionImage {
  buffer: Buffer;
  mimeType: 'image/jpeg';
  width?: number;
  height?: number;
}

const VISION_MAX_DIMENSION = 2048;
const TESSERACT_MAX_WIDTH = 2400;

/**
 * Normalizes uploaded images before they are sent to a vision model or Tesseract.
 * Keeping this in one module makes the two OCR paths behave consistently and
 * prevents large camera images from consuming unnecessary request tokens.
 */
export class ImagePreprocessor {
  async prepareForVision(buffer: Buffer): Promise<PreparedVisionImage> {
    try {
      const result = await sharp(buffer)
        .rotate()
        .resize({
          width: VISION_MAX_DIMENSION,
          height: VISION_MAX_DIMENSION,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });

      return {
        buffer: result.data,
        mimeType: 'image/jpeg',
        width: result.info.width,
        height: result.info.height,
      };
    } catch (error) {
      throw this.toPreprocessingError(error);
    }
  }

  async prepareForTesseract(buffer: Buffer): Promise<Buffer> {
    try {
      return await sharp(buffer)
        .rotate()
        .resize({
          width: TESSERACT_MAX_WIDTH,
          withoutEnlargement: true,
        })
        .grayscale()
        .removeAlpha()
        .toColourspace('b-w')
        .normalize()
        .sharpen({ sigma: 1 })
        .png()
        .toBuffer();
    } catch (error) {
      throw this.toPreprocessingError(error);
    }
  }

  private toPreprocessingError(error: unknown): Error {
    const detail = error instanceof Error ? error.message : 'unsupported or corrupted image data';
    return new Error(`Unable to preprocess image for OCR: ${detail}`);
  }
}

export const imagePreprocessor = new ImagePreprocessor();

export default ImagePreprocessor;
