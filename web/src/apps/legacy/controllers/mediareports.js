import { ServerConnections } from 'lib/jellyfin-apiclient';
import { ReportTickets } from 'scripts/community/reportTickets';
import 'scripts/community/community.scss';
import 'scripts/community/mediaReports.scss';

export default class MediaReportsPage {
    constructor(view) {
        this.tickets = new ReportTickets(view, 'admin', () => ServerConnections.currentApiClient()?.serverId());
    }
}
