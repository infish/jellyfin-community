import { afterEach, expect, test, vi } from 'vitest';
vi.mock('./api', () => ({ communityFetch: vi.fn(), communityImage: vi.fn() }));
import { communityFetch, communityImage } from './api';
import { showAnnouncementOnce } from './announcement';
import { AnnouncementAdmin, SUGGESTED_ANNOUNCEMENT } from './announcementAdmin';

// jsdom has no modal dialogs.
// eslint-disable-next-line compat/compat
HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
};
// eslint-disable-next-line compat/compat
HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
};

afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(communityFetch).mockReset();
    document.body.innerHTML = '';
    window.location.hash = '';
});

const announcement = {
    id: '11111111-2222-3333-4444-555555555555', title: 'New: reports', body: '<b>Plain</b>\nsecond line',
    button: { action: 'my-reports', label: 'Moje hlášení', path: '#/my-reports' },
    closeLabel: 'Rozumím',
    images: ['/api/community/announcements/11111111-2222-3333-4444-555555555555/images/0']
};

test('shows the announcement as plain text and remembers the dismissal', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:screenshot');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(communityImage).mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    vi.mocked(communityFetch).mockImplementation(async path => (path === '/announcements/current' ? { announcement } : { ok: true }));
    await showAnnouncementOnce();
    const dialog = document.querySelector('.communityAnnouncementDialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('h2')?.textContent).toBe('New: reports');
    expect(dialog.querySelector('.communityAnnouncementBody')?.textContent).toBe('<b>Plain</b>\nsecond line');
    expect(dialog.querySelector('b')).toBeNull();
    expect(dialog.querySelector('.communityAnnouncementClose')?.textContent).toBe('Rozumím');
    expect(dialog.querySelector('.communityAnnouncementGo')?.textContent).toBe('Moje hlášení');
    expect(communityImage).toHaveBeenCalledWith('/announcements/11111111-2222-3333-4444-555555555555/images/0');
    await vi.waitFor(() => expect(dialog.querySelector('img')?.getAttribute('src')).toBe('blob:screenshot'));

    // A second home visit while it is open does not stack another popup.
    await showAnnouncementOnce();
    expect(document.querySelectorAll('.communityAnnouncementDialog')).toHaveLength(1);

    (dialog.querySelector('.communityAnnouncementGo') as HTMLButtonElement).click();
    expect(document.querySelector('.communityAnnouncementDialog')).toBeNull();
    expect(window.location.hash).toBe('#/my-reports');
    expect(communityFetch).toHaveBeenCalledWith(`/announcements/${announcement.id}/dismiss`, { method: 'PUT' });
});

test('waiting announcements are shown one after the other', async () => {
    const second = { ...announcement, id: '66666666-7777-8888-9999-000000000000', title: 'Second', button: null, images: [] };
    const queue = [{ ...announcement, images: [] }, second];
    vi.mocked(communityFetch).mockImplementation(async path => {
        if (path === '/announcements/current') return { announcement: queue[0] ?? null };
        queue.shift();
        return { ok: true };
    });
    await showAnnouncementOnce();
    expect(document.querySelector('h2')?.textContent).toBe('New: reports');
    (document.querySelector('.communityAnnouncementClose') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector('h2')?.textContent).toBe('Second'));
    (document.querySelector('.communityAnnouncementClose') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(communityFetch).toHaveBeenCalledWith(`/announcements/${second.id}/dismiss`, { method: 'PUT' }));
    await vi.waitFor(() => expect(vi.mocked(communityFetch).mock.calls.filter(([path]) => path === '/announcements/current')).toHaveLength(3));
    expect(document.querySelector('.communityAnnouncementDialog')).toBeNull();
});

test('does nothing when there is nothing new or the service is down', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.mocked(communityFetch).mockResolvedValueOnce({ announcement: null });
    await showAnnouncementOnce();
    vi.mocked(communityFetch).mockRejectedValueOnce(new Error('offline'));
    await showAnnouncementOnce();
    expect(document.querySelector('.communityAnnouncementDialog')).toBeNull();
});

test('the admin panel offers the reports text and publishes it', async () => {
    const people = [{ name: 'Anna', seen: true }, { name: 'Ben', seen: false }];
    let current: unknown = null;
    vi.mocked(communityFetch).mockImplementation(async (path: string, options?: RequestInit) => {
        if (path === '/announcements/admin') return { announcement: current, people: current ? people : [] };
        if (path === '/announcements' && options?.method === 'POST') {
            current = { ...announcement, ...JSON.parse(String(options.body)) };
        }
        return {};
    });
    const container = document.createElement('section');
    document.body.append(container);
    const admin = new AnnouncementAdmin(container);
    await admin.load();
    expect((container.querySelector('input') as HTMLInputElement).value).toBe(SUGGESTED_ANNOUNCEMENT.title);
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('my-reports');

    container.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(container.textContent).toContain('Seen by 1 of 2'));
    expect(container.textContent).toContain('Not seen yet: Ben');
    expect(communityFetch).toHaveBeenCalledWith('/announcements', {
        method: 'POST',
        body: JSON.stringify({
            title: SUGGESTED_ANNOUNCEMENT.title, body: SUGGESTED_ANNOUNCEMENT.body, action: 'my-reports',
            buttonLabel: 'Moje hlášení', closeLabel: 'Rozumím', images: []
        })
    });
});
