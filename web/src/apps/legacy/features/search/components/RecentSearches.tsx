import { useQuery } from '@tanstack/react-query';
import React, { type FC, useCallback } from 'react';

import { useApi } from 'hooks/useApi';
import globalize from 'lib/globalize';
import { householdFeaturesEnabled } from 'scripts/community/clientCompatibility';
import { clearSearchHistory, fetchSearchHistory, searchHistoryKey } from 'scripts/community/searchHistory';
import Button from 'elements/emby-button/Button';

interface RecentSearchesProps {
    onSelect: (term: string) => void;
}

/** The person's last 5 searches, newest first, shown above Jellyfin's suggestions. */
const RecentSearches: FC<RecentSearchesProps> = ({ onSelect }) => {
    const { user } = useApi();
    const userId = user?.Id;
    const { data: searches } = useQuery({
        queryKey: searchHistoryKey(userId),
        queryFn: ({ signal }) => fetchSearchHistory(signal),
        enabled: !!userId && householdFeaturesEnabled(),
        refetchOnWindowFocus: false,
        retry: false
    });

    const onPick = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
        const term = e.currentTarget.dataset.term;
        if (term) onSelect(term);
    }, [onSelect]);

    const onClear = useCallback(() => {
        clearSearchHistory(userId).catch(error => console.warn('[SearchHistory] could not clear', error));
    }, [userId]);

    if (!searches?.length) return null;

    return (
        <div
            className='verticalSection recentSearches'
            style={{ textAlign: 'center' }}
        >
            <h2 className='sectionTitle padded-left padded-right'>
                {globalize.translate('RecentSearches')}
            </h2>
            <div className='recentSearchesList padded-left padded-right'>
                {searches.map(term => (
                    <div key={term}>
                        <Button
                            type='button'
                            className='button-link recentSearch'
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em', padding: '0.5em 1em' }}
                            icon='history'
                            iconPos='LEFT'
                            title={term}
                            data-term={term}
                            onClick={onPick}
                        />
                    </div>
                ))}
                <div>
                    <Button
                        type='button'
                        className='button-link recentSearchesClear'
                        style={{ padding: '0.5em 1em', fontSize: '85%', opacity: 0.7 }}
                        title={globalize.translate('ClearRecentSearches')}
                        onClick={onClear}
                    />
                </div>
            </div>
        </div>
    );
};

export default RecentSearches;
