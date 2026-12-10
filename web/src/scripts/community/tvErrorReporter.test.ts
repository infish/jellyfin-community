import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'acorn';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
const source = /<script id="tvErrorReporter">([\s\S]*?)<\/script>/.exec(html)![1];
const tv = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/38.0.2125.122 Safari/537.36 WebAppManager';
interface Entry { kind: string; message: string; source: string }
let sent: { url: string; headers: Record<string, string>; body: { userAgent: string; entries: Entry[] } }[] = [];
const originalConsoleError = console.error;

class FakeXhr {
    url = '';
    headers: Record<string, string> = {};
    open(_method: string, url: string) { this.url = url; }
    setRequestHeader(name: string, value: string) { this.headers[name] = value; }
    send(body: string) { sent.push({ url: this.url, headers: this.headers, body: JSON.parse(body) }); }
}

beforeEach(() => {
    sent = [];
    vi.useFakeTimers();
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ AccessToken: 'tv-token' }] }));
});
afterEach(() => {
    console.error = originalConsoleError;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
});

function run(ua: string) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    // eslint-disable-next-line sonarjs/code-eval
    new Function(source)();
}

test('the reporter is plain ES5, so it parses on Chrome 38', () => {
    expect(() => parse(source, { ecmaVersion: 5 })).not.toThrow();
});

test('a TV reports errors and console errors with its sign-in token', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    run(tv);
    window.dispatchEvent(new ErrorEvent('error', { message: 'Uncaught TypeError: undefined is not a function', filename: 'main.js', lineno: 3, colno: 7, error: new TypeError('undefined is not a function') }));
    console.error('Playback failed', { code: 1 });
    vi.advanceTimersByTime(2500);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('/api/community/client-errors');
    expect(sent[0].headers.Authorization).toBe('Bearer tv-token');
    expect(sent[0].body.userAgent).toBe(tv);
    expect(sent[0].body.entries.map((e) => e.kind)).toEqual(['hello', 'error', 'console']);
    expect(sent[0].body.entries[1].source).toBe('main.js:3:7');
    expect(sent[0].body.entries[2].message).toBe('Playback failed {"code":1}');
});

test('reports wait until someone is signed in', () => {
    localStorage.clear();
    run(tv);
    vi.advanceTimersByTime(2500);
    expect(sent).toHaveLength(0);
    localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ AccessToken: 'later' }] }));
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
    expect(sent[0].headers.Authorization).toBe('Bearer later');
});

test('desktop and phone browsers send nothing', () => {
    const listen = vi.spyOn(window, 'addEventListener');
    run('Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0 Safari/537.36');
    vi.advanceTimersByTime(10000);
    expect(listen).not.toHaveBeenCalled();
    expect(console.error).toBe(originalConsoleError);
    expect(sent).toHaveLength(0);
});
