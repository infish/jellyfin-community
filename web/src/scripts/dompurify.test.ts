import { expect, test } from 'vitest';
import DOMPurify, { pickDOMPurify } from './dompurify';

test('modern browsers keep DOMPurify 3', () => {
    expect(DOMPurify.version).toMatch(/^3\./);
    expect(DOMPurify.sanitize('<img src=x onerror=alert(1)><b>ok</b>')).toBe('<img src="x"><b>ok</b>');
});

test('a browser where DOMPurify 3 throws gets the fallback', () => {
    const broken = {
        sanitize: () => {
            throw new TypeError('Illegal invocation');
        }
    };
    const fallback = { sanitize: (html: string) => html };
    expect(pickDOMPurify(broken, fallback)).toBe(fallback);
    expect(pickDOMPurify(fallback, broken)).toBe(fallback);
});

test('the fallback is DOMPurify 2.5.9 and still sanitizes', async () => {
    const legacy = (await import('dompurify-legacy')).default;
    expect(legacy.version).toBe('2.5.9');
    expect(legacy.sanitize('<img src=x onerror=alert(1)><b>ok</b>')).toBe('<img src="x"><b>ok</b>');
});
