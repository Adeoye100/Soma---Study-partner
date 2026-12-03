import sharp from 'sharp';
import { ImageParser, clearVisionModelCooldowns } from './ImageParser';
import { config } from '@/config';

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

  it('rotates to the next key on HTTP 400 API_KEY_INVALID instead of blacklisting the model', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Introduction to OOP' }] } }],
      }), { status: 200 }));
    global.fetch = fetchMock as typeof fetch;

    const parser = new ImageParser(
      ['bad-key', 'good-key'],
      ['gemini-3.5-flash-lite'],
    );
    const image = await sharp({
      create: { width: 80, height: 40, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer();

    const result = await parser.parseBuffer(image, 'outline.jpg');

    expect(result.text).toContain('Introduction to OOP');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('bad-key');
    expect(fetchMock.mock.calls[1][1].headers['x-goog-api-key']).toBe('good-key');
  });

  it('defaults geminiOcrModels to active Gemini 3.5+ models instead of retired 2.0/2.5 models', () => {
    expect(config.geminiOcrModels[0]).toBe('gemini-3.5-flash-lite');
    expect(config.geminiOcrModels).not.toContain('gemini-2.0-flash-lite');
    expect(config.geminiOcrModels).not.toContain('gemini-2.5-flash-lite');
  });
});
