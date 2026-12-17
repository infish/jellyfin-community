import { afterEach, expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ calls: [] as { path: string, options: RequestInit }[], fail: false }));
vi.mock('./api', () => ({
    communityFetch: vi.fn(async (path: string, options: RequestInit) => {
        state.calls.push({ path, options });
        if (state.fail) throw new Error('Community service returned 502');
        return { searches: ['Pelíšky', 'Batman', 42] };
    })
}));
vi.mock('utils/query/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn(() => Promise.resolve()), setQueryData: vi.fn() } }));
import { clearSearchHistory, fetchSearchHistory, isResultClick, recordSearch, searchHistoryKey } from './searchHistory';
import { queryClient } from 'utils/query/queryClient';

afterEach(() => {
    state.calls = [];
    state.fail = false;
    vi.clearAllMocks();
    document.body.innerHTML = '';
});

test('lists only text searches, as the service returns them', async () => {
    expect(await fetchSearchHistory()).toEqual(['Pelíšky', 'Batman']);
    expect(state.calls[0].path).toBe('/search-history');
});

test('remembers a trimmed search and refreshes the list', async () => {
    await recordSearch('  batman  ', 'alice');
    expect(state.calls).toEqual([{ path: '/search-history', options: { method: 'POST', body: JSON.stringify({ term: 'batman' }) } }]);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: searchHistoryKey('alice') });
});

test('ignores empty searches and never breaks searching when the service is down', async () => {
    await recordSearch('   ', 'alice');
    expect(state.calls).toEqual([]);
    state.fail = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(recordSearch('batman', 'alice')).resolves.toBeUndefined();
    warn.mockRestore();
});

test('clearing empties the list straight away', async () => {
    await clearSearchHistory('alice');
    expect(state.calls[0]).toEqual({ path: '/search-history', options: { method: 'DELETE' } });
    expect(queryClient.setQueryData).toHaveBeenCalledWith(searchHistoryKey('alice'), []);
});

test('only clicks on result cards count as opening a result', () => {
    document.body.innerHTML = '<div class="card"><button class="play"></button></div><h2 class="title"></h2>';
    expect(isResultClick(document.querySelector('.play'))).toBe(true);
    expect(isResultClick(document.querySelector('.title'))).toBe(false);
    expect(isResultClick(null)).toBe(false);
});
