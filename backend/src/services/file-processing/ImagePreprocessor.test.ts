import sharp from 'sharp';
import { ImagePreprocessor } from './ImagePreprocessor';

describe('ImagePreprocessor', () => {
  const preprocessor = new ImagePreprocessor();

  it('rotates EXIF-oriented images and limits vision dimensions', async () => {
    const source = await sharp({
      create: {
        width: 3000,
        height: 1200,
        channels: 3,
        background: { r: 245, g: 245, b: 245 },
      },
    })
      .withMetadata({ orientation: 6 })
      .png()
      .toBuffer();

    const prepared = await preprocessor.prepareForVision(source);
    const metadata = await sharp(prepared.buffer).metadata();

    expect(prepared.mimeType).toBe('image/jpeg');
    expect(metadata.format).toBe('jpeg');
    expect(Math.max(metadata.width || 0, metadata.height || 0)).toBeLessThanOrEqual(2048);
    expect(metadata.width).toBe(819);
    expect(metadata.height).toBe(2048);
  });

  it('creates normalized grayscale PNG output for Tesseract', async () => {
    const source = await sharp({
      create: {
        width: 3000,
        height: 800,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    }).png().toBuffer();

    const prepared = await preprocessor.prepareForTesseract(source);
    const metadata = await sharp(prepared).metadata();

    expect(metadata.format).toBe('png');
    expect(metadata.width).toBe(2400);
    expect(metadata.channels).toBe(1);
  });

  it('rejects invalid image buffers with a descriptive error', async () => {
    await expect(preprocessor.prepareForVision(Buffer.from('not an image')))
      .rejects.toThrow(/Unable to preprocess image for OCR/i);
    await expect(preprocessor.prepareForTesseract(Buffer.from('not an image')))
      .rejects.toThrow(/Unable to preprocess image for OCR/i);
  });
});
