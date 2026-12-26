import { afterEach, expect, test, vi } from 'vitest';

const { fill, filledOnPage } = vi.hoisted(() => {
    const onPage: boolean[] = [];
    return {
        filledOnPage: onPage,
        fill: (elem: HTMLElement) => {
            onPage.push(elem.isConnected);
            elem.innerHTML = '<div is="emby-scroller"></div>';
        }
    };
});

vi.mock('components/layoutManager', () => ({ default: { tv: false } }));
vi.mock('hooks/api/useUserViews', () => ({ getUserViewsQuery: () => ({}) }));
vi.mock('lib/globalize', () => ({ default: { translate: (key: string) => key } }));
vi.mock('lib/jellyfin-apiclient/ServerConnections', () => ({ default: { getApi: () => ({}) } }));
vi.mock('utils/dashboard', () => ({ default: {} }));
vi.mock('utils/query/queryClient', () => ({ queryClient: { fetchQuery: async () => ({ Items: [{ Id: 'shows' }] }) } }));
vi.mock('scripts/community/clientCompatibility', () => ({ householdFeaturesEnabled: () => true }));
vi.mock('components/homesections/sections/activeRecordings', () => ({ loadRecordings: fill }));
vi.mock('components/homesections/sections/libraryButtons', () => ({ loadLibraryButtons: fill }));
vi.mock('components/homesections/sections/libraryTiles', () => ({ loadLibraryTiles: fill }));
vi.mock('components/homesections/sections/liveTv', () => ({ loadLiveTV: fill }));
vi.mock('components/homesections/sections/nextUp', () => ({ loadNextUp: fill }));
vi.mock('components/homesections/sections/recentlyAdded', () => ({ loadRecentlyAdded: fill }));
vi.mock('components/homesections/sections/resume', () => ({ loadResume: fill }));
vi.mock('elements/emby-button/paper-icon-button-light', () => ({}));
vi.mock('elements/emby-button/emby-button', () => ({}));
vi.mock('elements/emby-itemscontainer/emby-itemscontainer', () => ({}));
vi.mock('elements/emby-scroller/emby-scroller', () => ({}));

import { loadSections } from 'components/homesections/homesections';
import { arrangeHomeSections } from './homeOrder';

afterEach(() => {
    document.body.innerHTML = '';
});

// A row that leaves the page and comes back gets its scroll buttons twice,
// and crashes the page when the buttons load slowly.
test('home rows are put on the page once, already in order', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const requests = document.createElement('section');
    const community = document.createElement('section');
    const removed: Node[] = [];
    const collect = (records: MutationRecord[]) => {
        records.forEach(record => {
            removed.push(...Array.from(record.removedNodes));
        });
    };
    const observer = new MutationObserver(collect);
    observer.observe(host, { childList: true });

    await loadSections(
        host,
        { serverId: () => 'server' },
        { Id: 'user' },
        { get: () => null },
        (rows: HTMLElement) => arrangeHomeSections(rows, requests, community)
    );

    collect(observer.takeRecords());
    observer.disconnect();
    expect(removed).toEqual([]);
    expect(filledOnPage.length).toBeGreaterThan(0);
    expect(filledOnPage).not.toContain(false);

    const order = Array.from(host.children) as HTMLElement[];
    const types = order.map(row => row.dataset.homeSection);
    expect(order[0]).toBe(requests);
    expect(types[1]).toBe('resume');
    expect(types.indexOf('nextup')).toBeLessThan(types.indexOf('latestmedia'));
    expect(order.indexOf(community)).toBeGreaterThan(types.indexOf('latestmedia'));
    expect(types[types.length - 1]).toBe('smalllibrarytiles');
});
