import { afterEach, expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ calls: [] as { path: string, options: RequestInit }[] }));
vi.mock('scripts/community/api', () => ({
    communityFetch: vi.fn(async (path: string, options: RequestInit) => {
        state.calls.push({ path, options });
        return { ok: true };
    })
}));
vi.mock('utils/query/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn(() => Promise.resolve()) } }));
import { canRemoveFromNextUp, removeFromNextUp } from './removeFromNextUp';
import { queryClient } from 'utils/query/queryClient';

afterEach(() => {
    state.calls = [];
    vi.clearAllMocks();
    document.body.innerHTML = '';
});

function cardIn(rowAttributes: string) {
    document.body.innerHTML = `<div ${rowAttributes}><div class="card"><button class="menu"></button></div></div>`;
    return document.querySelector('.menu');
}
const episode = { Id: 'episode1', Type: 'Episode', SeriesId: 'series1' };

test('offered only for episodes opened from a Next Up row', () => {
    expect(canRemoveFromNextUp(episode, cardIn('data-nextup="true"'))).toBe(true);
    expect(canRemoveFromNextUp(episode, cardIn('class="resume"'))).toBe(false);
    expect(canRemoveFromNextUp(episode, null)).toBe(false);
    expect(canRemoveFromNextUp({ ...episode, Type: 'Movie' }, cardIn('data-nextup="true"'))).toBe(false);
    expect(canRemoveFromNextUp({ ...episode, SeriesId: null }, cardIn('data-nextup="true"'))).toBe(false);
});

test('remembers the show and the suggested episode, then refreshes Next Up', async () => {
    await removeFromNextUp(episode, 'alice');
    expect(state.calls).toEqual([{ path: '/next-up/hidden', options: { method: 'POST', body: JSON.stringify({ seriesId: 'series1', episodeId: 'episode1' }) } }]);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['User', 'alice', 'NextUp'] });
});

test('does nothing without a signed-in user', async () => {
    await expect(removeFromNextUp(episode, '')).rejects.toThrow();
    expect(state.calls).toEqual([]);
});
