import { communityFetch } from './api';
import { householdFeaturesEnabled } from './clientCompatibility';
import { queryClient } from 'utils/query/queryClient';

/** React Query key for the signed-in person's recent searches. */
export const searchHistoryKey = (userId?: string) => ['Community', 'SearchHistory', userId];

/** The person's last searches, newest first. Kept by our community service so every device shows the same list. */
export async function fetchSearchHistory(signal?: AbortSignal): Promise<string[]> {
    const data = await communityFetch('/search-history', { signal });
    return Array.isArray(data.searches) ? data.searches.filter((term: unknown) => typeof term === 'string') : [];
}

/**
 * Remember a search. Never throws: if the community service is unreachable,
 * searching still works, the term is just not remembered.
 */
export async function recordSearch(term: string, userId?: string) {
    const clean = term.trim();
    if (!clean || !householdFeaturesEnabled()) return;
    try {
        await communityFetch('/search-history', { method: 'POST', body: JSON.stringify({ term: clean }) });
        await queryClient.invalidateQueries({ queryKey: searchHistoryKey(userId) });
    } catch (error) {
        console.warn('[SearchHistory] could not save the search', error);
    }
}

export async function clearSearchHistory(userId?: string) {
    await communityFetch('/search-history', { method: 'DELETE' });
    queryClient.setQueryData(searchHistoryKey(userId), []);
}

/** True when a click inside the search results opened one of them (a card). */
export function isResultClick(target: EventTarget | null) {
    return !!(target as Element | null)?.closest?.('.card');
}
