import type { Api } from '@jellyfin/sdk/lib/api';
import { getUserDataApi } from '@jellyfin/sdk/lib/utils/api/user-data-api';

import { queryClient } from 'utils/query/queryClient';

/** Clear only the signed-in user's resume point; never delete media or mark it played. */
export async function removeFromContinueWatching(api: Api, itemId: string, userId: string) {
    if (!itemId || !userId) throw new Error('A signed-in user and movie are required');
    const userDataApi = getUserDataApi(api);
    const { data } = await userDataApi.getItemUserData({ itemId, userId });
    await userDataApi.updateItemUserData({
        itemId,
        userId,
        updateUserItemDataDto: {
            Rating: data.Rating,
            UnplayedItemCount: data.UnplayedItemCount,
            PlayCount: data.PlayCount,
            IsFavorite: data.IsFavorite,
            Likes: data.Likes,
            LastPlayedDate: data.LastPlayedDate,
            Played: data.Played,
            Key: data.Key,
            PlaybackPositionTicks: 0
        }
    });
    await queryClient.invalidateQueries({ queryKey: ['User', userId, 'ResumeItems'] });
}
