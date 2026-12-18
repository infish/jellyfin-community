import { describe, expect, test } from 'vitest';

import { barWidths, el as element, formatAxisMinutes, formatClock, formatHours, labelIndices, niceTicks, rangeLabel, renderOverview, renderTitle, renderViewer } from './analytics';

const totals = { watchMs: 0, plays: 0, activeViewers: 0, titles: 0, movies: 0, episodes: 0 };
const rowTexts = (root: Element) => [...root.querySelectorAll('.analyticsShareRow')].map(row => [...row.children].map(child => child.textContent).filter(Boolean).join(' '));
const lastReadout = (root: Element) => [...root.querySelectorAll('.analyticsReadout')].pop()?.textContent;
const linkTo = (root: Element, href: string) => [...root.querySelectorAll('a')].find(a => a.getAttribute('href') === href);
const overview = (extra = {}) => ({
    totals, previousWatchMs: 0, perDay: [], viewers: [], titles: [], genres: [], actors: { shows: [], movies: [] }, directors: { shows: [], movies: [] },
    /* eslint-disable-next-line @typescript-eslint/naming-convention */
    resolution: { '4K': 0, '1080p': 0, '720p': 0, SD: 0 }, playMethod: { DirectPlay: 0, DirectStream: 0, Transcode: 0 }, devices: [], ...extra
});

describe('formatHours', () => {
    test('rounds to whole hours', () => {
        expect(formatHours(212 * 3600000)).toBe('212 h');
        expect(formatHours(211.6 * 3600000)).toBe('212 h');
    });
    test('uses minutes under one hour', () => {
        expect(formatHours(45 * 60000)).toBe('45 min');
        expect(formatHours(0)).toBe('0 min');
    });
});

describe('barWidths', () => {
    test('scales to the maximum', () => {
        expect(barWidths([10, 5, 0])).toEqual(['100%', '50%', '0%']);
    });
    test('all zeros stay at 0%', () => {
        expect(barWidths([0, 0])).toEqual(['0%', '0%']);
        expect(barWidths([])).toEqual([]);
    });
    test('accepts an explicit maximum', () => {
        expect(barWidths([5], 20)).toEqual(['25%']);
    });
});

describe('el', () => {
    test('appends nested arrays of nodes instead of stringifying them', () => {
        const node = element('div', '', ['a', [document.createElement('span'), [document.createElement('b')]], null]);
        expect(node.textContent).not.toContain('[object');
        expect(node.querySelectorAll('span, b').length).toBe(2);
    });
});

describe('chart axes', () => {
    test('niceTicks picks a round step with at most four gridlines', () => {
        expect(niceTicks(130, [5, 10, 15, 30, 60, 120])).toEqual({ top: 180, ticks: [0, 60, 120, 180] });
        expect(niceTicks(7, [1, 2, 5])).toEqual({ top: 8, ticks: [0, 2, 4, 6, 8] });
        expect(niceTicks(0, [1, 2])).toEqual({ top: 1, ticks: [0, 1] });
    });
    test('formatAxisMinutes switches to hours from one hour', () => {
        expect(formatAxisMinutes(30)).toBe('30 min');
        expect(formatAxisMinutes(120)).toBe('2 h');
        expect(formatAxisMinutes(90)).toBe('1.5 h');
    });
    test('labelIndices labels every day of a week and four points of longer ranges', () => {
        expect(labelIndices(2)).toEqual([0, 1]);
        expect(labelIndices(31)).toEqual([0, 10, 20, 30]);
    });
});

test('rangeLabel names every range', () => {
    expect(rangeLabel('7d')).toBe('7 days');
    expect(rangeLabel('30d')).toBe('30 days');
    expect(rangeLabel('year')).toBe('This year');
    expect(rangeLabel('all')).toBe('All time');
});

describe('renderOverview', () => {
    test('renders setup message when setupNeeded', () => {
        const el = renderOverview({ overview: overview({ setupNeeded: true }), range: '30d' });
        expect(el.textContent).toContain('library key');
        expect(el.querySelector('a[href="#/request-media"]')).not.toBeNull();
        expect(el.querySelector('.analyticsStat')).toBeNull();
    });

    test('shows a warning banner when the key is set and collection is stale or missing', () => {
        const now = 10_000_000;
        const banner = (health: unknown) => renderOverview({ overview: overview({ health }), range: '30d', now }).querySelector('.analyticsWarning');
        expect(banner({ lastPollAt: null, lastError: { message: 'Jellyfin refused the key', at: now }, lastLibraryRefreshAt: null })?.textContent)
            .toBe('Stats collection isn\'t working: Jellyfin refused the key');
        expect(banner({ lastPollAt: now - 6 * 60000, lastError: null, lastLibraryRefreshAt: null })?.textContent).toBe('Stats collection isn\'t working.');
        expect(banner({ lastPollAt: now - 4 * 60000, lastError: null, lastLibraryRefreshAt: null })).toBeNull();
        expect(banner(undefined)).toBeNull();
        const setup = renderOverview({ overview: overview({ setupNeeded: true, health: { lastPollAt: null, lastError: null, lastLibraryRefreshAt: null } }), range: '30d', now });
        expect(setup.querySelector('.analyticsWarning')).toBeNull();
    });

    test('shows an insights-unavailable note instead of the section when insights failed', () => {
        const base = overview({ totals: { ...totals, plays: 1, watchMs: 3600000 } });
        const failed = renderOverview({ overview: base, insightsError: 'Server error', range: '30d' });
        expect(failed.textContent).toContain('Insights unavailable: Server error');
        expect(failed.textContent).not.toContain('Library and server insights');
    });

    test('shows top actors and directors in four lists, split into shows and movies', () => {
        const person = (name: string) => ({ name, watchMs: 3600000, titles: 1 });
        const el = renderOverview({ overview: overview({ totals: { ...totals, plays: 1, watchMs: 3600000 },
            actors: { shows: [person('Amanda Tapping')], movies: [person('Keanu Reeves')] }, directors: { shows: [person('Peter DeLuise')], movies: [] } }), range: '30d' });
        const lists = [...el.querySelectorAll('.analyticsPeople .analyticsCard')].map(card => card.textContent);
        expect(lists).toEqual([
            expect.stringMatching(/^Top actors in shows.*Amanda Tapping/), expect.stringMatching(/^Top actors in movies.*Keanu Reeves/),
            expect.stringMatching(/^Top directors in shows.*Peter DeLuise/), expect.stringMatching(/^Top directors in movies.*No data yet/)
        ]);
    });

    test('renders empty-state when totals.plays is 0', () => {
        const el = renderOverview({ overview: overview(), range: '30d' });
        expect(el.textContent).toContain('Stats start counting from now');
        expect(el.querySelector('.analyticsStat')).toBeNull();
    });

    test('renders sections and links when there are plays', () => {
        const el = renderOverview({
            range: '7d',
            overview: overview({
                totals: { watchMs: 7200000, plays: 3, activeViewers: 1, titles: 2, movies: 1, episodes: 1 }, previousWatchMs: 3600000,
                perDay: [{ day: '2026-12-01', movieMs: 3600000, seriesMs: 3600000 }],
                viewers: [{ userId: 'u1', name: 'Ann', watchMs: 7200000, plays: 3, topGenre: 'Drama' }],
                titles: [{ itemId: 't1', name: '<b>Movie</b>', type: 'Movie', plays: 2, watchMs: 3600000, viewers: 1, finishedPct: 50 }],
                genres: [{ genre: 'Drama', watchMs: 7200000 }, { genre: 'Comedy', watchMs: 3600000 }],
                activity: {
                    watchMs: Array.from({ length: 7 }, (_, d) => Array.from({ length: 8 }, (_unused, slot) => (d === 1 && slot === 6 ? 5400000 : 0))),
                    viewers: Array.from({ length: 7 }, (_, d) => Array.from({ length: 8 }, (_unused, slot) => (d === 1 && slot === 6 ? 2 : 0)))
                },
                /* eslint-disable-next-line @typescript-eslint/naming-convention */
                resolution: { '4K': 0, '1080p': 3, '720p': 1, SD: 0 }, devices: [{ device: 'TV', watchMs: 3 }, { device: 'Phone', watchMs: 1 }]
            }),
            insights: {
                neverWatched: { count: 3, total: 10, biggest: [{ name: 'Big', sizeBytes: 58e9 }] }, givenUp: [], newAdditionsWatchedPct: 64,
                seriesFollowing: { started: 9, continuing: 5 }, peak: { streams: 0, at: null, transcoding: 0 },
                transcodeReasons: [{ reason: 'AudioCodecNotSupported', pct: 52 }], decades: [{ decade: '2020s', pct: 44 }], audioLanguages: [], subtitlesOnPct: 41
            }
        });
        expect(el.textContent).toContain('+100% vs previous 7 days');
        expect(el.textContent).not.toContain('[object');
        expect(el.querySelectorAll('.analyticsBarRow').length).toBe(2);
        expect(rowTexts(el)).toEqual(expect.arrayContaining(['1080p 75%', '720p 25%', 'TV 75%', 'Phone 25%']));
        expect([...el.querySelectorAll('.analyticsYTick')].map(tick => tick.textContent)).toEqual(['0', '30 min', '1 h', '1.5 h', '2 h']);
        expect(el.querySelector('.analyticsXAxis')?.textContent).toBe('1 Dec');
        const column = el.querySelector('.analyticsColumn') as HTMLButtonElement | null;
        column?.click();
        expect(el.querySelector('.analyticsReadout')?.textContent).toBe('Tue 1 Dec: 2 h (movies 1 h, series 1 h)');
        expect(el.textContent).toContain('Busiest: Tuesday 18–21');
        const cells = el.querySelectorAll('.analyticsHeatCell') as NodeListOf<HTMLButtonElement>;
        expect(cells.length).toBe(56);
        cells[8 + 6].click();
        expect(lastReadout(el)).toBe('Tuesday 18–21: 1.5 h, 2 people');
        cells[0].click();
        expect(lastReadout(el)).toBe('Monday 0–3: nothing watched');
        expect(linkTo(el, '#/analytics?viewer=u1&range=7d')?.textContent).toBe('Ann');
        const title = linkTo(el, '#/analytics?title=t1&range=7d');
        expect(title?.textContent).toBe('<b>Movie</b>');
        expect(el.querySelector('b')).toBeNull();
        expect(el.textContent).toContain('Library and server insights');
        expect(rowTexts(el)).toContain('Audio codec not supported 52%');
        expect(rowTexts(el)).toContain('Big 58 GB');
    });
});

test('renderViewer and renderTitle render their sections', () => {
    const viewer = renderViewer({
        range: '30d',
        viewerId: 'u1',
        data: { name: 'Ann', watchMs: 3600000, sharePct: 33, plays: 4, movies: 1, episodes: 3, topGenre: 'Drama',
            heatmap: Array.from({ length: 7 }, (_, i) => Array.from({ length: 8 }, (_unused, j) => (i === 2 && j === 6 ? 3600000 : 0))),
            titles: [{ itemId: 't1', name: 'Show', watchMs: 3600000, genre: 'Drama' }], devices: [{ device: 'Phone', pct: 100 }] }
    });
    expect(viewer.querySelectorAll('.analyticsHeatCell').length).toBe(56);
    expect(viewer.textContent).toContain('33% of all watching');
    expect(rowTexts(viewer)).toEqual(['Phone 100%']);
    expect(viewer.querySelector('a')?.getAttribute('href')).toBe('#/analytics?range=30d');
    const title = renderTitle({
        range: '30d',
        data: { item: { itemId: 't1', type: 'Movie', name: 'Film', year: 2001, genres: ['Drama'] }, plays: 2, viewers: 1, watchMs: 7200000, finishedPct: 50,
            dropoff: Array.from({ length: 20 }, () => 80), who: [{ name: 'Ann', lastAt: Date.now(), progressPct: 100, finishedCount: 2, device: 'TV' }],
            perWeek: [{ week: '2026-11-30', plays: 2 }] }
    });
    expect(title.querySelectorAll('.analyticsDropoffBar').length).toBe(20);
    expect(title.textContent).toContain('Finished ×2');
    expect([...title.querySelectorAll('.analyticsYTick')].map(tick => tick.textContent)).toEqual(['0%', '50%', '100%', '0', '1', '2']);
    expect(title.textContent).toContain('30 Nov');
    expect(title.querySelector('h1')?.textContent).toBe('Film');
});

describe('averages', () => {
    const averages = { perDayMs: 30 * 60000, perViewerMs: 5 * 3600000, perActiveDayMs: 2 * 3600000, activeDays: 4, sittingMs: 90 * 60000, sittings: 6,
        episodesPerSitting: 2.4, completionPct: { movies: 78, episodes: null }, typicalStartMinute: 20 * 60 + 30,
        addedToWatchedDays: { movies: 3, movieCount: 1, episodes: 1, episodeCount: 3 },
        streak: { days: 4, from: '2026-12-12', to: '2026-12-15' }, personStreak: { name: 'Ann', days: 3, from: '2026-12-12', to: '2026-12-14' } };

    test('formatClock shows a 12-hour time', () => {
        expect(formatClock(20 * 60 + 30)).toBe('8:30 PM');
        expect(formatClock(0)).toBe('12:00 AM');
        expect(formatClock(12 * 60 + 15)).toBe('12:15 PM');
    });

    test('the overview shows an Averages card with every average', () => {
        const root = renderOverview({ overview: overview({ totals: { ...totals, plays: 1, watchMs: 3600000 }, averages }), range: '30d' });
        const tiles = [...root.querySelectorAll('.analyticsAverage')].map(node => node.textContent);
        expect(tiles).toHaveLength(6);
        expect(tiles[0]).toContain('Every day30 min'); expect(tiles[0]).toContain('Days with watching2 h'); expect(tiles[0]).toContain('5 h per person');
        expect(tiles[1]).toContain('78%'); expect(tiles[1]).toContain('–');
        expect(root.querySelectorAll('.analyticsRingFill')).toHaveLength(1);
        expect(tiles[2]).toContain('8:30 PM');
        expect(tiles[3]).toContain('1.5 h'); expect(tiles[3]).toContain('2.4 episodes'); expect(root.querySelectorAll('.analyticsPip:not(.analyticsStreakDay)')).toHaveLength(3);
        expect(tiles[4]).toContain('Longest daily streak4 days12 Dec – 15 Dec · best person: Ann, 3 days'); expect(root.querySelectorAll('.analyticsStreakDay')).toHaveLength(4);
        expect(tiles[5]).toContain('1.5 days'); expect(tiles[5]).toContain('movies 3 days · episodes 1 day');
    });

    test('a viewer page shows the same averages for one person, without per person and added-to-watched', () => {
        const root = renderViewer({ range: '30d', viewerId: 'u1', data: { name: 'Ann', watchMs: 3600000, sharePct: 33, plays: 4, movies: 1, episodes: 3, topGenre: null,
            heatmap: Array.from({ length: 7 }, () => Array(8).fill(0)), titles: [], devices: [], averages } });
        const tiles = [...root.querySelectorAll('.analyticsAverage')].map(node => node.textContent);
        expect(tiles).toHaveLength(5);
        expect(tiles[0]).not.toContain('per person');
        expect(tiles[4]).not.toContain('best person');
        expect(tiles.some(text => text.startsWith('Added to first watched'))).toBe(false);
    });
});
