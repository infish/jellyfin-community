import { afterEach, expect, test, vi } from 'vitest';
import { ReportTickets } from './reportTickets';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communityFetch: fetchMock, communityImage: vi.fn() }));
vi.mock('./reportsSummary', () => ({ notifyReportsChanged: vi.fn() }));

class FakeObserver {
    observe() { /* Screenshots are not part of these tests. */ }
    unobserve() { /* No-op. */ }
    disconnect() { /* No-op. */ }
}

afterEach(() => {
    document.body.replaceChildren();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
});

function page(withFilter: boolean) {
    const view = document.createElement('div');
    view.innerHTML = `${withFilter ? '<select class="mediaReportsFilter"><option value="active" selected>Active</option><option value="closed">Closed</option></select>' : ''}
        <p class="mediaReportsStatus"></p><div class="mediaReportsList"></div><button class="mediaReportsMore" hidden></button>`;
    document.body.append(view);
    return view;
}

const report = {
    id: 'media-report-fixture-a', reporterName: 'Viewer', itemId: 'a'.repeat(32), itemTitle: 'Example (2020)',
    message: 'Audio drifts.', createdAt: 1, updatedAt: 2, status: 'waiting', screenshotCount: 0,
    screenshotsRemoved: false, replyCount: 1, unread: true
};
const ticket = {
    ...report, actions: ['reply', 'cancel'], isOwner: true,
    events: [{ id: 1, authorName: 'Admin', fromAdmin: true, action: 'ask', status: 'waiting', body: 'Which TV?', createdAt: 2 }]
};

test('reporters see status, the admin question and can reply', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    fetchMock.mockImplementation(async (path: string, options?: { method?: string, body?: string }) => {
        if (path === '/reports/mine') return { items: [report], nextCursor: null };
        if (options?.method === 'POST') return { id: report.id, status: 'open' };
        return ticket;
    });
    const view = page(false);
    new ReportTickets(view, 'mine', () => 'server');
    view.dispatchEvent(new Event('viewshow'));
    await vi.waitFor(() => expect(view.querySelector('.mediaReportsCard')).not.toBeNull());
    expect(view.querySelector('.mediaReportsStatusChip')?.textContent).toBe('Needs your reply');
    expect(view.querySelector('.mediaReportsUnread')?.textContent).toBe('New reply');
    expect(view.querySelector('h2 a')?.getAttribute('href')).toBe(`#/details?id=${report.itemId}&serverId=server`);

    view.querySelector<HTMLButtonElement>('.mediaReportsToggle')?.click();
    await vi.waitFor(() => expect(view.querySelector('.mediaReportsEvent')?.textContent).toContain('Which TV?'));
    expect(view.querySelector('.mediaReportsEvent')?.textContent).toContain('Admin (admin) asked a question');
    expect(view.querySelector('.mediaReportsUnread')).toBeNull();
    const buttons = [...view.querySelectorAll<HTMLButtonElement>('.mediaReportsReply button')];
    expect(buttons.map(button => button.textContent)).toEqual(['Reply', 'Cancel report']);

    buttons[0].click();
    expect(view.querySelector('.mediaReportsReply [role="alert"]')?.textContent).toBe('Write a message first.');
    view.querySelector<HTMLTextAreaElement>('.mediaReportsReply textarea')!.value = ' Living room TV ';
    buttons[0].click();
    await vi.waitFor(() => expect(view.querySelector('.mediaReportsStatusChip')?.textContent).toBe('Open'));
    expect(fetchMock).toHaveBeenCalledWith(`/reports/${report.id}/updates`, expect.objectContaining({
        method: 'POST', body: JSON.stringify({ action: 'reply', message: 'Living room TV' })
    }));
});

test('admins filter the inbox by status', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    fetchMock.mockResolvedValue({ items: [], nextCursor: null });
    const view = page(true);
    new ReportTickets(view, 'admin', () => undefined);
    view.dispatchEvent(new Event('viewshow'));
    await vi.waitFor(() => expect(view.querySelector('.mediaReportsStatus')?.textContent).toBe('No reports here.'));
    expect(fetchMock).toHaveBeenLastCalledWith('/reports?status=active', expect.anything());
    const filter = view.querySelector<HTMLSelectElement>('.mediaReportsFilter')!;
    filter.value = 'closed';
    filter.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith('/reports?status=closed', expect.anything()));
});
