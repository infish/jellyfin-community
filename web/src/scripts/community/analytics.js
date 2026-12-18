// Pure render helpers for the admin Analytics page. Everything is built with DOM nodes and textContent.

const HOUR = 3600000;
const RANGES = ['7d', '30d', 'year', 'all'];
const LABELS = new Map([['7d', '7 days'], ['30d', '30 days'], ['year', 'This year'], ['all', 'All time']]);
const PREVIOUS = new Map([['7d', 'previous 7 days'], ['30d', 'previous 30 days'], ['year', 'previous period']]);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SLOTS = ['0–3', '3–6', '6–9', '9–12', '12–15', '15–18', '18–21', '21–24'];
const REQUESTS_HREF = '#/request-media';

export function formatHours(ms) {
    const value = Number(ms) || 0;
    return value < HOUR ? `${Math.round(value / 60000)} min` : `${Math.round(value / HOUR)} h`;
}

function hoursValue(ms) {
    const hours = (Number(ms) || 0) / HOUR;
    return hours >= 10 ? String(Math.round(hours)) : String(Math.round(hours * 10) / 10);
}

export function barWidths(values, max = Math.max(0, ...values)) {
    return values.map(value => (max > 0 ? `${Math.round(Math.min(value, max) / max * 1000) / 10}%` : '0%'));
}

export function rangeLabel(range) {
    return LABELS.get(range) || LABELS.get('30d');
}

export function analyticsHref({ title, viewer, range } = {}) {
    const query = new URLSearchParams();
    if (title) query.set('title', title);
    if (viewer) query.set('viewer', viewer);
    if (range) query.set('range', range);
    const text = query.toString();
    const suffix = text ? `?${text}` : '';
    return `#/analytics${suffix}`;
}

export function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1e12) return `${Math.round(value / 1e11) / 10} TB`;
    if (value >= 1e9) return `${Math.round(value / 1e9)} GB`;
    return `${Math.max(1, Math.round(value / 1e6))} MB`;
}

function humanize(text) {
    const words = String(text).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatAgo(at, now = Date.now()) {
    if (!at) return '';
    const seconds = Math.round((at - now) / 1000);
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    for (const [unit, size] of units) {
        if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
    }
    return 'just now';
}

export function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    // Children may be nested arrays (helpers return lists of nodes); flatten them so nothing is stringified.
    for (const child of [content ?? []].flat(Infinity)) {
        if (child != null && child !== false) node.append(child);
    }
    return node;
}

function link(text, href, className) {
    const anchor = el('a', className, text);
    anchor.href = href;
    return anchor;
}

const card = (className, children) => el('section', `analyticsCard ${className || ''}`.trim(), children);
const heading = (text, level = 'h2') => el(level, 'analyticsCardTitle', text);
const note = text => el('p', 'analyticsNote', text);
const muted = text => el('span', 'analyticsMuted', text);

function stat(label, value, sub, subClass) {
    return el('div', 'analyticsStat', [
        el('span', 'analyticsMuted', label),
        el('span', 'analyticsStatValue', value),
        sub ? el('span', subClass || 'analyticsMuted analyticsSmall', sub) : null
    ]);
}

function table(columns, rows, className) {
    const head = el('tr', '', columns.map(column => {
        const th = el('th', column.right ? 'analyticsRight' : '', column.label);
        th.scope = 'col';
        return th;
    }));
    const body = rows.map(cells => el('tr', '', cells.map((cell, index) => el('td', columns[index].right ? 'analyticsRight' : '', cell))));
    return el('table', `analyticsTable ${className || ''}`.trim(), [el('thead', '', head), el('tbody', '', body)]);
}

function rangeBar(range, params) {
    return el('nav', 'analyticsRanges', RANGES.map(key => {
        const anchor = link(rangeLabel(key), analyticsHref({ ...params, range: key }), 'analyticsRange');
        anchor.setAttribute('aria-current', key === range ? 'true' : 'false');
        return anchor;
    }));
}

function pageHeader(title, subtitle, range, params) {
    return el('div', 'analyticsHeader', [
        el('div', 'analyticsHeaderText', [el('h1', '', title), subtitle ? el('p', 'analyticsMuted', subtitle) : null]),
        rangeBar(range, params)
    ]);
}

function backLink(range) {
    return link('← Back to Analytics', analyticsHref({ range }), 'analyticsBack');
}

function message(text, children = []) {
    return el('div', 'analyticsMessage', [el('p', '', text), ...children]);
}

/** One row per item: optional colour swatch, name on the left, value on the right. */
function shareList(items, empty = 'No data yet') {
    if (!items.length) return el('span', 'analyticsMuted', empty);
    return el('ul', 'analyticsShareList', items.map(item => el('li', 'analyticsShareRow', [
        item.className ? el('span', `analyticsSwatch ${item.className}`) : null,
        el('span', 'analyticsShareLabel', item.label),
        el('span', 'analyticsShareValue', item.value)
    ])));
}

function formatDuration(ms) {
    return (Number(ms) || 0) < HOUR ? formatHours(ms) : `${hoursValue(ms)} h`;
}

export function formatClock(minute) {
    const h = Math.floor(minute / 60) % 24, m = minute % 60;
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const dash = '–';
const pctOrDash = value => (value == null ? dash : `${value}%`);
const daysText = value => (value == null ? dash : `${value} ${value === 1 ? 'day' : 'days'}`);

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, children) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, String(value));
    for (const child of [children ?? []].flat()) if (child) node.append(child);
    return node;
}

/** One average tile: label on top, a small picture, then the number and a short note. */
function averageTile(label, visual, value, sub, className) {
    return el('div', `analyticsStat analyticsAverage ${className || ''}`.trim(), [
        el('span', 'analyticsMuted', label), visual, value != null ? el('span', 'analyticsStatValue', value) : null,
        sub ? el('span', 'analyticsMuted analyticsSmall', sub) : null
    ]);
}

/** Two horizontal bars on one scale: every day vs only days with watching. */
function dailyBars(a) {
    const rows = [['Every day', a.perDayMs, 'analyticsMovies'], ['Days with watching', a.perActiveDayMs, 'analyticsSeries']].filter(row => row[1] != null);
    const widths = barWidths(rows.map(row => row[1]));
    return el('div', 'analyticsAvgBars', rows.map(([label, ms, cls], index) => {
        const bar = el('span', `analyticsAvgBar ${cls}`);
        bar.style.width = widths[index];
        const row = el('div', 'analyticsAvgBarRow', [el('span', 'analyticsSmall', label), el('span', 'analyticsAvgTrack', bar), el('strong', '', formatDuration(ms))]);
        row.title = `${label}: ${formatDuration(ms)} on average`;
        return row;
    }));
}

/** A ring filled to pct, with the number inside. */
function ring(pct, label, cls) {
    const r = 26, length = 2 * Math.PI * r, value = pct ?? 0;
    const node = el('div', 'analyticsRing', [
        svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, [
            svg('circle', { cx: 32, cy: 32, r, class: 'analyticsRingTrack' }),
            pct == null ? null : svg('circle', { cx: 32, cy: 32, r, class: `analyticsRingFill ${cls}`, 'stroke-dasharray': `${length * value / 100} ${length}`, transform: 'rotate(-90 32 32)' })
        ]),
        el('span', 'analyticsRingValue', pctOrDash(pct)),
        el('span', 'analyticsSmall analyticsMuted', label)
    ]);
    node.title = pct == null ? `${label}: no data yet` : `${label}: people get ${pct}% of the way through on average`;
    return node;
}

/** A 24-hour dial (midnight at the top) with a hand pointing at the usual start time. */
function clockDial(minute) {
    const angle = minute / 1440 * 2 * Math.PI, x = 40 + 28 * Math.sin(angle), y = 40 - 28 * Math.cos(angle);
    const ticks = [['0', 40, 10], ['6', 72, 43], ['12', 40, 76], ['18', 8, 43]].map(([text, tx, ty]) => {
        const label = svg('text', { x: tx, y: ty, class: 'analyticsDialText', 'text-anchor': 'middle' });
        label.textContent = text;
        return label;
    });
    return el('div', 'analyticsDial', svg('svg', { viewBox: '0 0 80 80', role: 'img', 'aria-label': `24-hour clock showing ${formatClock(minute)}` }, [
        svg('circle', { cx: 40, cy: 40, r: 28, class: 'analyticsDialFace' }),
        ...ticks,
        svg('line', { x1: 40, y1: 40, x2: x, y2: y, class: 'analyticsDialHand' }),
        svg('circle', { cx: x, cy: y, r: 4.5, class: 'analyticsDialDot' }),
        svg('circle', { cx: 40, cy: 40, r: 2, class: 'analyticsDialHub' })
    ]));
}

/** Episode blocks: one per episode in a typical sitting, the last one partly filled. */
function episodePips(count) {
    const full = Math.floor(count), part = count - full, pips = [];
    for (let index = 0; index < Math.min(full, 8); index++) pips.push(el('span', 'analyticsPip analyticsSeries'));
    if (part > 0 && full < 8) {
        const fill = el('span', 'analyticsPipFill analyticsSeries');
        fill.style.width = `${Math.round(part * 100)}%`;
        pips.push(el('span', 'analyticsPip analyticsPipPart', fill));
    }
    const node = el('div', 'analyticsPips', pips);
    node.title = `${count} episodes in a typical sitting`;
    return node;
}

/** Added ●───── n days ─────● First watched */
function addedTimeline(days) {
    return el('div', 'analyticsTimeline', [
        el('div', 'analyticsTimelineLine', [el('span', 'analyticsTimelineDot'), el('span', 'analyticsTimelineDays', daysText(days)), el('span', 'analyticsTimelineDot analyticsTimelineEnd')]),
        el('div', 'analyticsTimelineLabels analyticsSmall analyticsMuted', [el('span', '', 'Added'), el('span', '', 'First watched')])
    ]);
}

/** Longest run of days in a row: one block per day (up to 14), the dates, and the best single person on the overview. */
function streakTile(streak, person) {
    if (!streak) return averageTile('Longest daily streak', null, dash, 'days in a row with watching', 'analyticsAverageStreak');
    const blocks = Array.from({ length: Math.min(streak.days, 14) }, () => el('span', 'analyticsPip analyticsStreakDay'));
    if (streak.days > 14) blocks.push(el('span', 'analyticsSmall analyticsMuted', `+${streak.days - 14}`));
    const strip = el('div', 'analyticsPips', blocks);
    strip.title = `${streak.days} days in a row with watching`;
    const dates = streak.days > 1 ? `${shortDate(streak.from)} – ${shortDate(streak.to)}` : shortDate(streak.from);
    const best = person ? ` · best person: ${person.name || 'Unknown'}, ${daysText(person.days)}` : '';
    return averageTile('Longest daily streak', strip, daysText(streak.days), `${dates}${best}`, 'analyticsAverageStreak');
}

/** "Averages" card. The overview passes everyone's numbers (with per person and added-to-watched); a viewer page passes one person's. */
function averagesCard(a, everyone) {
    const done = a.completionPct || {};
    const tiles = [
        averageTile('Daily watching', a.perDayMs ? dailyBars(a) : null, null,
            everyone && a.perViewerMs != null ? `${formatDuration(a.perViewerMs)} per person in this range · ${a.activeDays} ${a.activeDays === 1 ? 'day' : 'days'} with watching`
                : `${a.activeDays} ${a.activeDays === 1 ? 'day' : 'days'} with watching`),
        averageTile('How far people get', el('div', 'analyticsRings', [ring(done.movies, 'Movies', 'analyticsRingMovies'), ring(done.episodes, 'Episodes', 'analyticsRingSeries')]),
            null, 'average share of a movie or episode watched'),
        averageTile('Usual start time', a.typicalStartMinute == null ? null : clockDial(a.typicalStartMinute),
            a.typicalStartMinute == null ? dash : formatClock(a.typicalStartMinute), 'around when a sitting begins'),
        averageTile('A typical sitting', a.episodesPerSitting ? episodePips(a.episodesPerSitting) : null, a.sittingMs == null ? dash : formatDuration(a.sittingMs),
            [a.episodesPerSitting ? `${a.episodesPerSitting} episodes when watching shows` : null, `${a.sittings} ${a.sittings === 1 ? 'sitting' : 'sittings'}`].filter(Boolean).join(' · '))
    ];
    const added = a.addedToWatchedDays;
    const bottom = [streakTile(a.streak, everyone ? a.personStreak : null)];
    if (everyone && added) {
        const count = added.movieCount + added.episodeCount;
        const days = count ? round1((((added.movies ?? 0) * added.movieCount) + ((added.episodes ?? 0) * added.episodeCount)) / count) : null;
        bottom.push(averageTile('Added to first watched', count ? addedTimeline(days) : null, count ? null : dash,
            count ? `movies ${daysText(added.movies)} · episodes ${daysText(added.episodes)}` : 'only items added since stats started', 'analyticsAverageWide'));
    }
    return card('', [
        el('div', 'analyticsCardHead', [heading('Averages'), muted(everyone ? 'everyone, in this date range' : 'in this date range')]),
        el('div', 'analyticsGrid analyticsGridAverages', tiles),
        el('div', 'analyticsAveragesBottom', bottom)
    ]);
}

function round1(value) {
    return Math.round(value * 10) / 10;
}

function parseDay(day) {
    const [year, month, date] = String(day).split('-').map(Number);
    return new Date(year, month - 1, date);
}

function shortDate(day) {
    return parseDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Picks a round step so 0..max fits in at most four gridlines. Returns the axis top and the tick values. */
export function niceTicks(max, steps) {
    const largest = steps[steps.length - 1];
    const step = steps.find(candidate => Math.ceil(max / candidate) <= 4) ?? largest * Math.ceil(max / (4 * largest));
    const count = Math.max(1, Math.ceil(max / step));
    return { top: step * count, ticks: Array.from({ length: count + 1 }, (_, index) => index * step) };
}

const MINUTE_STEPS = [5, 10, 15, 30, 60, 120, 180, 300, 600, 1200, 3000, 6000];
const COUNT_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

export function formatAxisMinutes(minutes) {
    if (!minutes) return '0';
    return minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
}

/** Indices that get a label under a chart with `count` columns: all of them for a week, otherwise about four spread out. */
export function labelIndices(count) {
    if (count <= 7) return Array.from({ length: count }, (_, index) => index);
    return [...new Set([0, Math.round((count - 1) / 3), Math.round(2 * (count - 1) / 3), count - 1])];
}

/** Wraps a column chart with a labelled Y axis, gridlines and an X axis row below it. */
function plot(chart, ticks, top, formatTick, xAxis) {
    const yAxis = el('div', 'analyticsYAxis', ticks.map(value => {
        const label = el('span', 'analyticsYTick', formatTick(value));
        label.style.bottom = `${top ? value / top * 100 : 0}%`;
        return label;
    }));
    const lines = ticks.filter(Boolean).map(value => {
        const line = el('div', 'analyticsGridLine');
        line.style.bottom = `${value / top * 100}%`;
        return line;
    });
    return el('div', 'analyticsPlot', [yAxis, el('div', 'analyticsPlotArea', [...lines, chart]), el('span'), xAxis]);
}

/** An X axis row whose cells line up with the chart columns; only some cells carry text. */
function xLabels(count, text, className) {
    const shown = new Set(labelIndices(count));
    return el('div', `analyticsXAxis ${className}`, Array.from({ length: count }, (_, index) => {
        const cell = el('span', 'analyticsSlot analyticsXCell', shown.has(index) ? text(index) : null);
        if (count > 7 && index === 0) cell.classList.add('analyticsXFirst');
        if (count > 7 && index === count - 1) cell.classList.add('analyticsXLast');
        return cell;
    }));
}

function barList(rows) {
    const widths = barWidths(rows.map(row => row.value));
    return rows.map((row, index) => {
        const fill = el('div', 'analyticsBarFill');
        fill.style.width = widths[index];
        return el('div', 'analyticsBarRow', [
            el('div', 'analyticsBarLabel', [el('span', '', row.label), muted(row.text)]),
            el('div', 'analyticsBarTrack', fill)
        ]);
    });
}

function stackedBar(parts, className) {
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    const bar = el('div', `analyticsStack ${className || ''}`.trim());
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', parts.map(part => `${part.label} ${part.pct}%`).join(', '));
    for (const part of parts) {
        if (!part.value) continue;
        const segment = el('div', `analyticsStackPart ${part.className}`);
        segment.style.width = `${total ? part.value / total * 100 : 0}%`;
        bar.append(segment);
    }
    return bar;
}

function shares(entries, total) {
    return entries.map(entry => ({ ...entry, pct: total ? Math.round(100 * entry.value / total) : 0 }));
}

function dayDetail(day) {
    const date = parseDay(day.day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const total = day.movieMs + day.seriesMs;
    if (!total) return `${date}: nothing watched`;
    return `${date}: ${formatDuration(total)} (movies ${formatDuration(day.movieMs)}, series ${formatDuration(day.seriesMs)})`;
}

function dailyChart(perDay) {
    const maxMinutes = Math.max(0, ...perDay.map(day => (day.movieMs + day.seriesMs) / 60000));
    const { top, ticks } = niceTicks(maxMinutes, MINUTE_STEPS);
    const topMs = top * 60000;
    const movies = barWidths(perDay.map(day => day.movieMs), topMs);
    const series = barWidths(perDay.map(day => day.seriesMs), topMs);
    const density = perDay.length > 60 ? 'analyticsDense' : '';
    const chart = el('div', `analyticsChart analyticsColumns analyticsDays ${density}`.trim());
    const readout = el('p', 'analyticsReadout analyticsMuted analyticsSmall', 'Tap a bar to see that day');
    readout.setAttribute('aria-live', 'polite');
    let selected = null;
    perDay.forEach((day, index) => {
        const seriesPart = el('div', 'analyticsSeries');
        const moviePart = el('div', 'analyticsMovies');
        seriesPart.style.height = series[index];
        moviePart.style.height = movies[index];
        const column = el('button', 'analyticsSlot analyticsColumn', [seriesPart, moviePart]);
        column.type = 'button';
        const detail = dayDetail(day);
        column.title = detail;
        column.setAttribute('aria-label', detail);
        column.addEventListener('click', () => {
            selected?.classList.remove('analyticsSelected');
            column.classList.add('analyticsSelected');
            selected = column;
            chart.classList.add('analyticsHasSelection');
            readout.textContent = detail;
            readout.classList.remove('analyticsMuted');
        });
        chart.append(column);
    });
    const axis = xLabels(perDay.length, index => shortDate(perDay[index].day), `analyticsColumns analyticsDays ${density}`.trim());
    return [plot(chart, ticks, top, formatAxisMinutes, axis), readout];
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function slotDetail(dayIndex, slot, ms, viewers) {
    const when = `${DAY_NAMES[dayIndex]} ${SLOTS[slot]}`;
    if (!ms) return `${when}: nothing watched`;
    if (viewers == null) return `${when}: ${formatDuration(ms)}`;
    return `${when}: ${formatDuration(ms)}, ${viewers} ${viewers === 1 ? 'person' : 'people'}`;
}

/** Weekday x 3-hour heat map; tapping a square shows its watch time (and viewer count when given) below the grid. */
function heatGrid(watchMs, viewers) {
    const max = Math.max(0, ...watchMs.flat());
    const grid = el('div', 'analyticsHeat', [el('span'), ...SLOTS.map(slot => el('span', 'analyticsHeatHead', slot))]);
    const readout = el('p', 'analyticsReadout analyticsMuted analyticsSmall', 'Tap a square to see that time');
    readout.setAttribute('aria-live', 'polite');
    let selected = null;
    watchMs.forEach((row, dayIndex) => {
        grid.append(el('span', 'analyticsHeatHead', DAYS[dayIndex]));
        row.forEach((ms, slot) => {
            const level = ms > 0 && max > 0 ? Math.max(1, Math.ceil(4 * ms / max)) : 0;
            const cell = el('button', `analyticsHeatCell analyticsHeat${level}`);
            cell.type = 'button';
            const detail = slotDetail(dayIndex, slot, ms, viewers?.[dayIndex]?.[slot]);
            cell.title = detail;
            cell.setAttribute('aria-label', detail);
            cell.addEventListener('click', () => {
                selected?.classList.remove('analyticsSelected');
                cell.classList.add('analyticsSelected');
                selected = cell;
                readout.textContent = detail;
                readout.classList.remove('analyticsMuted');
            });
            grid.append(cell);
        });
    });
    return [grid, readout];
}

/** The busiest weekday and time slot, as a short sentence, or null when nothing was watched. */
export function busiestSlot(watchMs) {
    let best = null;
    watchMs.forEach((row, dayIndex) => {
        row.forEach((ms, slot) => {
            if (ms > 0 && (!best || ms > best.ms)) best = { dayIndex, slot, ms };
        });
    });
    return best && `Busiest: ${DAY_NAMES[best.dayIndex]} ${SLOTS[best.slot]}`;
}

function peopleList(title, people) {
    return [
        heading(title),
        people.length ?
            el('ol', 'analyticsRanking', people.map(person => el('li', '', [person.name, ' ', muted(`· ${formatHours(person.watchMs)} · ${person.titles} ${person.titles === 1 ? 'title' : 'titles'}`)]))) :
            note('No data yet')
    ];
}

function formatPeak(peak) {
    if (!peak?.at) return 'No streams yet';
    const when = new Date(peak.at);
    const text = `${when.toLocaleDateString('en-GB', { weekday: 'short' })} ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    return `${text}, ${peak.transcoding} of them transcoding`;
}

function insightCard(title, big, bigNote, lines) {
    return card('analyticsInsight', [
        heading(title, 'h3'),
        big == null ? null : el('span', 'analyticsStatValue', [big, bigNote ? ' ' : null, bigNote ? el('span', 'analyticsStatUnit', bigNote) : null]),
        ...lines.map(line => (line.node ?? el('span', line.small ? 'analyticsMuted analyticsSmall' : 'analyticsInline', line.text)))
    ]);
}

function insightsSection(insights) {
    const never = insights.neverWatched;
    const percent = pct => `${pct}%`;
    const biggest = never.biggest.length ?
        [{ small: true, text: 'Biggest' }, { node: shareList(never.biggest.map(item => ({ label: item.name, value: formatBytes(item.sizeBytes) }))) }] :
        [{ small: true, text: 'Nothing to clean up' }];
    return el('div', 'analyticsInsights', [
        el('h2', 'analyticsSectionTitle', 'Library and server insights'),
        el('div', 'analyticsGrid analyticsGridInsights', [
            insightCard('Never watched', never.count.toLocaleString('en-US'), `of ${never.total.toLocaleString('en-US')} titles`, biggest),
            insightCard('Given up on', String(insights.givenUp.length), 'titles', [{ small: true, text: 'Started by 2+ people, nobody got past 30%' }]),
            insightCard('New additions watched', `${insights.newAdditionsWatchedPct}%`, null, [{ small: true, text: 'of titles added in this period got at least one play' }]),
            insightCard('Series progress', `${insights.seriesFollowing.continuing} / ${insights.seriesFollowing.started}`, null, [{ small: true, text: 'series started in this period that someone is still following' }]),
            insightCard('Busiest moment', String(insights.peak.streams), 'streams at once', [{ small: true, text: formatPeak(insights.peak) }]),
            insightCard('Why it transcoded', null, null, [
                { node: shareList(insights.transcodeReasons.map(item => ({ label: humanize(item.reason), value: percent(item.pct) })), 'Nothing was transcoded') },
                { small: true, text: 'Helps decide which files to re-encode' }
            ]),
            insightCard('By release decade', null, null, [{ node: shareList(insights.decades.map(item => ({ label: item.decade, value: percent(item.pct) }))) }]),
            insightCard('Languages', null, null, [
                { small: true, text: 'Audio' },
                { node: shareList(insights.audioLanguages.map(item => ({ label: item.lang, value: percent(item.pct) }))) },
                { text: `Subtitles on: ${insights.subtitlesOnPct}% of plays` }
            ])
        ])
    ]);
}

const STALE_POLL_MS = 5 * 60000;

function healthWarning(health, now) {
    if (!health || (health.lastPollAt != null && now - health.lastPollAt <= STALE_POLL_MS)) return null;
    const reason = health.lastError?.message;
    return el('div', 'analyticsWarning', reason ? `Stats collection isn't working: ${reason}` : 'Stats collection isn\'t working.');
}

/** @param {{ overview: any, insights?: any, insightsError?: string | null, range?: string, since?: number | null, now?: number }} options */
export function renderOverview({ overview, insights, insightsError, range = '30d', since, now = Date.now() }) {
    const root = el('div', 'analyticsView');
    if (overview.setupNeeded) {
        root.append(pageHeader('Analytics', 'Admin only', range, {}), message('Analytics needs the Jellyfin library key before it can count plays. Connect the library key on the Requests page.', [
            link('Open the Requests page', REQUESTS_HREF, 'analyticsLink')
        ]));
        return root;
    }
    const { totals } = overview;
    const subtitle = `Admin only · counting since ${since ? new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'stats were switched on'}`;
    root.append(pageHeader('Analytics', subtitle, range, {}));
    const warning = healthWarning(overview.health, now);
    if (warning) root.append(warning);
    if (!totals.plays) {
        root.append(message('Stats start counting from now. Plays appear here once someone has watched at least 2 minutes.'));
        return root;
    }
    const previous = overview.previousWatchMs;
    let delta = null;
    if (previous != null && previous > 0) {
        const change = Math.round(100 * (totals.watchMs - previous) / previous);
        delta = `${change >= 0 ? '+' : ''}${change}% vs ${PREVIOUS.get(range)}`;
    }
    root.append(el('div', 'analyticsGrid analyticsGridStats', [
        stat('Watch time', formatHours(totals.watchMs), delta, `analyticsSmall ${delta?.startsWith('-') ? 'analyticsDown' : 'analyticsUp'}`),
        stat('Plays', String(totals.plays), 'counted after 2 min of watching'),
        stat('Active viewers', String(totals.activeViewers), 'watched at least once'),
        stat('Titles watched', String(totals.titles), `${totals.movies} movies · ${totals.episodes} episodes`)
    ]));
    if (overview.averages) root.append(averagesCard(overview.averages, true));

    const viewerRows = overview.viewers.slice(0, 10).map(viewer => [
        link(viewer.name || 'Unknown', analyticsHref({ viewer: viewer.userId, range }), 'analyticsLink'), hoursValue(viewer.watchMs), viewer.topGenre || '–'
    ]);
    root.append(el('div', 'analyticsRow', [
        card('analyticsWide', [
            el('div', 'analyticsCardHead', [heading('Watch time per day'), muted('stacked by movies / series')]),
            dailyChart(overview.perDay),
            el('div', 'analyticsLegend', [
                el('span', '', [el('span', 'analyticsSwatch analyticsMovies'), 'Movies']),
                el('span', '', [el('span', 'analyticsSwatch analyticsSeries'), 'Series'])
            ])
        ]),
        card('analyticsNarrow', [
            heading('Who watches most'),
            table([{ label: 'Viewer' }, { label: 'Hours', right: true }, { label: 'Top genre' }], viewerRows)
        ])
    ]));

    if (overview.activity) {
        root.append(card('', [
            el('div', 'analyticsCardHead', [heading('When people watch'), muted('everyone, by day and time of day')]),
            note([busiestSlot(overview.activity.watchMs), 'Brighter means more watch time. Tap a square for details.'].filter(Boolean).join('. ')),
            heatGrid(overview.activity.watchMs, overview.activity.viewers)
        ]));
    }

    const titleRows = overview.titles.map(item => [
        link(item.name, analyticsHref({ title: item.itemId, range }), 'analyticsLink'), item.type === 'Series' ? 'Series' : 'Movie',
        String(item.plays), hoursValue(item.watchMs), String(item.viewers), `${item.finishedPct}%`
    ]);
    root.append(card('', [
        el('div', 'analyticsCardHead', [heading('Most-watched titles'), muted('click a title for its own stats')]),
        el('div', 'analyticsScroll', table([{ label: 'Title' }, { label: 'Type' }, { label: 'Plays', right: true }, { label: 'Hours', right: true },
            { label: 'Viewers', right: true }, { label: 'Finished', right: true }], titleRows, 'analyticsTitlesTable'))
    ]));

    const genreRows = overview.genres.slice(0, 8).map(genre => ({ label: genre.genre, text: formatHours(genre.watchMs), value: genre.watchMs }));
    const resolution = shares([
        { label: '4K', value: overview.resolution['4K'], className: 'analyticsPart1' }, { label: '1080p', value: overview.resolution['1080p'], className: 'analyticsPart2' },
        { label: '720p', value: overview.resolution['720p'], className: 'analyticsPart3' }, { label: 'SD', value: overview.resolution.SD, className: 'analyticsPart4' }
    ], Object.values(overview.resolution).reduce((sum, value) => sum + value, 0));
    const methods = shares([
        { label: 'Direct play', value: overview.playMethod.DirectPlay, className: 'analyticsPart1' }, { label: 'Direct stream', value: overview.playMethod.DirectStream, className: 'analyticsPart2' },
        { label: 'Transcode', value: overview.playMethod.Transcode, className: 'analyticsPart5' }
    ], Object.values(overview.playMethod).reduce((sum, value) => sum + value, 0));
    const deviceTotal = overview.devices.reduce((sum, device) => sum + device.watchMs, 0);
    const legend = parts => shareList(parts.filter(part => part.value).map(part => ({ label: part.label, value: `${part.pct}%`, className: part.className })));
    const devices = overview.devices.slice(0, 4).map(device => ({ label: device.device, value: `${deviceTotal ? Math.round(100 * device.watchMs / deviceTotal) : 0}%` }));
    root.append(el('div', 'analyticsGrid analyticsGridInsights analyticsPeople', [
        card('', peopleList('Top actors in shows', overview.actors.shows.slice(0, 5))),
        card('', peopleList('Top actors in movies', overview.actors.movies.slice(0, 5))),
        card('', peopleList('Top directors in shows', overview.directors.shows.slice(0, 5))),
        card('', peopleList('Top directors in movies', overview.directors.movies.slice(0, 5)))
    ]));
    root.append(el('div', 'analyticsGrid analyticsGridThree', [
        card('', [heading('By genre'), genreRows.length ? barList(genreRows) : note('No data yet')]),
        card('', [
            heading('Format and playback'),
            el('div', 'analyticsFormat', [muted('Resolution watched'), stackedBar(resolution), legend(resolution)]),
            el('div', 'analyticsFormat', [muted('Playback method'), stackedBar(methods), legend(methods)]),
            el('div', 'analyticsFormat', [muted('Top devices'), shareList(devices)])
        ])
    ]));
    if (insights) root.append(insightsSection(insights));
    else if (insightsError) root.append(message(`Insights unavailable: ${insightsError}`));
    return root;
}

function progressText(person) {
    if (person.finishedCount <= 0) return `${person.progressPct}%`;
    return person.finishedCount > 1 ? `Finished ×${person.finishedCount}` : 'Finished';
}

/** @param {{ data: any, range?: string, posterUrl?: string }} options */
export function renderTitle({ data, range = '30d', posterUrl }) {
    const root = el('div', 'analyticsView');
    const { item } = data;
    const kind = ['Series', 'Episode'].includes(item.type) ? item.type : 'Movie';
    const poster = el('div', 'analyticsPoster', 'Poster');
    if (posterUrl) {
        const image = document.createElement('img');
        image.alt = '';
        image.onerror = () => image.remove();
        image.src = posterUrl;
        poster.textContent = '';
        poster.append(image);
    }
    root.append(backLink(range), el('div', 'analyticsTitleHead', [
        poster,
        el('div', 'analyticsHeaderText', [
            el('h1', '', item.name),
            el('p', 'analyticsMuted', [kind, item.year, item.genres?.length ? item.genres.join(', ') : null].filter(Boolean).join(' · '))
        ])
    ]), rangeBar(range, { title: item.itemId }));
    root.append(el('div', 'analyticsGrid analyticsGridStats', [
        stat('Plays', String(data.plays)), stat('Different viewers', String(data.viewers)),
        stat('Total watch time', formatHours(data.watchMs)), stat('Watched to the end', `${data.finishedPct}%`)
    ]));
    const dropoff = el('div', 'analyticsChart analyticsColumns analyticsDropoff');
    barWidths(data.dropoff, 100).forEach((height, index) => {
        const bar = el('div', 'analyticsSlot analyticsDropoffBar');
        bar.style.height = height;
        bar.title = `${(index + 1) * 5}%: ${data.dropoff[index]}% of plays still watching`;
        dropoff.append(bar);
    });
    const who = data.who.map(person => [
        person.name, formatAgo(person.lastAt),
        progressText(person), person.device || '–'
    ]);
    root.append(el('div', 'analyticsRow', [
        card('analyticsHalf', [
            heading('Where people stop watching'), note(`Share of plays still watching at each point in the ${kind === 'Movie' ? 'film' : 'episode'}`),
            plot(dropoff, [0, 50, 100], 100, value => `${value}%`, el('div', 'analyticsAxis', [el('span', '', 'Start'), el('span', '', 'Halfway'), el('span', '', 'End')]))
        ]),
        card('analyticsHalf', [heading('Who watched it'), table([{ label: 'Viewer' }, { label: 'Last watched' }, { label: 'Progress', right: true }, { label: 'Device' }], who)])
    ]));
    const weekTicks = niceTicks(Math.max(0, ...data.perWeek.map(week => week.plays)), COUNT_STEPS);
    const weeks = el('div', 'analyticsChart analyticsColumns analyticsWeeks');
    barWidths(data.perWeek.map(week => week.plays), weekTicks.top).forEach((height, index) => {
        const bar = el('div', 'analyticsSlot analyticsWeekBar');
        bar.style.height = height;
        bar.title = `Week of ${shortDate(data.perWeek[index].week)}: ${data.perWeek[index].plays} plays`;
        weeks.append(bar);
    });
    const weekAxis = xLabels(data.perWeek.length, index => shortDate(data.perWeek[index].week), 'analyticsColumns analyticsWeeks');
    root.append(card('', [
        el('div', 'analyticsCardHead', [heading('Plays per week'), muted('plays, by week starting')]),
        plot(weeks, weekTicks.ticks, weekTicks.top, String, weekAxis)
    ]));
    return root;
}

/** @param {{ data: any, range?: string, viewerId?: string }} options */
export function renderViewer({ data, range = '30d', viewerId }) {
    const root = el('div', 'analyticsView');
    root.append(backLink(range), el('div', 'analyticsViewerHead', [
        el('span', 'analyticsAvatar', (data.name || '?').trim().slice(0, 2).toUpperCase()),
        el('div', 'analyticsHeaderText', [el('h1', '', data.name), el('p', 'analyticsMuted', rangeLabel(range))])
    ]), rangeBar(range, { viewer: viewerId }));
    root.append(el('div', 'analyticsGrid analyticsGridStats', [
        stat('Watch time', formatHours(data.watchMs), `${data.sharePct}% of all watching`), stat('Plays', String(data.plays)),
        stat('Movies / episodes', `${data.movies} / ${data.episodes}`), stat('Favourite genre', data.topGenre || '–')
    ]));
    if (data.averages && data.plays) root.append(averagesCard(data.averages, false));
    const grid = heatGrid(data.heatmap);
    const devices = shareList(data.devices.map(device => ({ label: device.device, value: `${device.pct}%` })));
    const rows = data.titles.map(item => [link(item.name, analyticsHref({ title: item.itemId, range }), 'analyticsLink'), hoursValue(item.watchMs), item.genre || '–']);
    root.append(el('div', 'analyticsRow', [
        card('analyticsHalf', [heading('When they watch'), note('Watch time by day and time of day, brighter means more. Tap a square for details.'), grid]),
        card('analyticsHalf', [
            heading('What they watched most'), table([{ label: 'Title' }, { label: 'Hours', right: true }, { label: 'Genre' }], rows),
            muted('Devices'), devices
        ])
    ]));
    return root;
}

export function renderError(text) {
    return el('div', 'analyticsView', message(text));
}
