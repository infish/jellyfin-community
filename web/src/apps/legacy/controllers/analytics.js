import { ServerConnections } from 'lib/jellyfin-apiclient';
import { communityFetch } from 'scripts/community/api';
import { renderError, renderOverview, renderTitle, renderViewer } from 'scripts/community/analytics';
import 'scripts/community/community.scss';
import 'scripts/community/analytics.scss';

const RANGES = ['7d', '30d', 'year', 'all'];
const STATS = '/admin/stats';

function readQuery() {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const range = params.get('range');
    return { title: params.get('title'), viewer: params.get('viewer'), range: RANGES.includes(range) ? range : '30d' };
}

function posterUrl(itemId) {
    try {
        return ServerConnections.currentApiClient()?.getScaledImageUrl(itemId, { type: 'Primary', maxWidth: 320 });
    } catch {
        return undefined;
    }
}

export default class AnalyticsPage {
    constructor(view) {
        this.view = view;
        this.revision = 0;
        this.show = () => {
            window.addEventListener('hashchange', this.load);
            this.load();
        };
        this.hide = () => {
            window.removeEventListener('hashchange', this.load);
            this.revision++;
        };
        this.load = () => {
            this.render();
        };
        view.addEventListener('viewshow', this.show);
        view.addEventListener('viewhide', this.hide);
    }

    async render() {
        const revision = ++this.revision;
        const status = this.view.querySelector('.analyticsStatus');
        const content = this.view.querySelector('.analyticsContent');
        const { title, viewer, range } = readQuery();
        status.textContent = 'Loading…';
        status.hidden = false;
        try {
            let node;
            if (title) {
                node = renderTitle({ data: await communityFetch(`${STATS}/titles/${encodeURIComponent(title)}?range=${range}`), range, posterUrl: posterUrl(title) });
            } else if (viewer) {
                node = renderViewer({ data: await communityFetch(`${STATS}/viewers/${encodeURIComponent(viewer)}?range=${range}`), range, viewerId: viewer });
            } else {
                let insightsError = null;
                const [overview, insights, state] = await Promise.all([
                    communityFetch(`${STATS}/overview?range=${range}`),
                    communityFetch(`${STATS}/insights?range=${range}`).catch(error => {
                        insightsError = error?.message || 'request failed';
                        return null;
                    }),
                    communityFetch(`${STATS}/status`).catch(() => null)
                ]);
                node = renderOverview({ overview, insights: overview.setupNeeded ? null : insights, insightsError: overview.setupNeeded ? null : insightsError, range, since: state?.since });
            }
            if (revision !== this.revision) return;
            content.textContent = '';
            content.append(node);
            status.hidden = true;
        } catch (error) {
            if (revision !== this.revision) return;
            content.textContent = '';
            content.append(renderError(error.message || 'Analytics is unavailable.'));
            status.hidden = true;
        }
    }
}
