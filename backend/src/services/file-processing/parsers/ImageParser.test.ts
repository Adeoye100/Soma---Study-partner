import sharp from 'sharp';
import { ImageParser, clearVisionModelCooldowns } from './ImageParser';

describe('ImageParser Gemini OCR failover', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearVisionModelCooldowns();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('rotates the dedicated OCR key after a rate limit and returns vision text', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Heading\nA study note.' }] } }],
      }), { status: 200 }));
    global.fetch = fetchMock as typeof fetch;

    const parser = new ImageParser(
      ['ocr-key-one', 'ocr-key-two'],
      ['gemini-2.5-flash-lite'],
    );
    const image = await sharp({
      create: { width: 80, height: 40, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer();

    const result = await parser.parseBuffer(image, 'notes.png');

    expect(result.text).toContain('A study note.');
    expect(result.metadata.confidence).toBe(0.93);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('ocr-key-one');
    expect(fetchMock.mock.calls[1][1].headers['x-goog-api-key']).toBe('ocr-key-two');
  });
});
