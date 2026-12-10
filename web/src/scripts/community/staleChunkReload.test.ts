import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'acorn';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
const source = /<script id="staleChunkReload">([\s\S]*?)<\/script>/.exec(html)![1];
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    sessionStorage.clear();
    // eslint-disable-next-line sonarjs/code-eval
    new Function(source)();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
});

function chunkError() {
    const error = new Error('Loading chunk 123 failed.\n(error: https://example/123.abc.chunk.js)');
    error.name = 'ChunkLoadError';
    return error;
}

test('stays plain ES5 so old TV browsers can run it', () => {
    expect(() => parse(source, { ecmaVersion: 5 })).not.toThrow();
});

test('reloads once when old code files are gone after an update', () => {
    expect(window.jellyfinCommunityReloadIfStale!(chunkError())).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
});

test('recognises CSS chunk failures and message-only errors', () => {
    const css = Object.assign(new Error('Loading CSS chunk 7 failed.'), { code: 'CSS_CHUNK_LOAD_FAILED' });
    expect(window.jellyfinCommunityReloadIfStale!(css)).toBe(true);
    sessionStorage.clear();
    expect(window.jellyfinCommunityReloadIfStale!('Loading chunk 9 failed.')).toBe(true);
});

test('does not reload again within a minute, so it cannot loop', () => {
    window.jellyfinCommunityReloadIfStale!(chunkError());
    expect(window.jellyfinCommunityReloadIfStale!(chunkError())).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
});

test('ignores other errors and offline browsers', () => {
    expect(window.jellyfinCommunityReloadIfStale!(new Error('Something else'))).toBe(false);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(window.jellyfinCommunityReloadIfStale!(chunkError())).toBe(false);
    expect(reload).not.toHaveBeenCalled();
});

test('reloads on an unhandled chunk failure from lazy-loaded code', () => {
    const event = new Event('unhandledrejection') as Event & { reason: unknown };
    event.reason = chunkError();
    window.dispatchEvent(event);
    expect(reload).toHaveBeenCalledTimes(1);
});
