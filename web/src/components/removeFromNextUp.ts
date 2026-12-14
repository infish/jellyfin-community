import { communityFetch } from 'scripts/community/api';
import { queryClient } from 'utils/query/queryClient';

/** Rows that list Next Up mark their container with this attribute. */
export const NEXT_UP_ATTRIBUTE = 'data-nextup';

interface NextUpCandidate {
    Id?: string | null;
    Type?: string | null;
    SeriesId?: string | null;
}

/** True when the menu was opened from a Next Up card for an episode of a show. */
export function canRemoveFromNextUp(item: NextUpCandidate, positionTo?: Element | null) {
    return item.Type === 'Episode' && !!item.SeriesId && !!item.Id
        && !!positionTo?.closest?.(`[${NEXT_UP_ATTRIBUTE}]`);
}

/**
 * Hide the show from the signed-in user's Next Up until they watch more of it.
 * Only our community service remembers this; Jellyfin's watch history is not changed.
 */
export async function removeFromNextUp(item: NextUpCandidate, userId: string) {
    if (!item.SeriesId || !item.Id || !userId) throw new Error('A signed-in user and episode are required');
    await communityFetch('/next-up/hidden', {
        method: 'POST',
        body: JSON.stringify({ seriesId: item.SeriesId, episodeId: item.Id })
    });
    await queryClient.invalidateQueries({ queryKey: ['User', userId, 'NextUp'] });
}
