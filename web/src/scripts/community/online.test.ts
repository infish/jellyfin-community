import { afterEach, expect, test, vi } from 'vitest';

vi.mock('./api', () => ({
    communityFetch: vi.fn(),
    profileAvatar: () => document.createElement('span')
}));
vi.mock('./presence', () => ({ heartbeat: vi.fn(async () => undefined) }));
vi.mock('./chat', () => ({ initializeChat: vi.fn() }));

import { communityFetch } from './api';
import { OnlinePanel } from './online';

afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

test('invisible removes the current user and green light immediately after saving', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const me = { id: 'self', name: 'Self', presenceVisible: true };
    vi.mocked(communityFetch).mockImplementation(async path => {
        if (path === '/presence/preference') return { visible: false };
        if (path === '/me') return { ...me, presenceVisible: false };
        return { users: [] };
    });
    const host = document.createElement('aside');
    document.body.append(host);
    const panel = new OnlinePanel(host);
    panel.active = true;
    panel.me = me;
    panel.renderUsers([{ id: 'self', name: 'Self' }]);
    await panel.setInvisible(true);
    expect(host.querySelector('.communityOnlineCount')?.textContent).toBe('0');
    expect(host.querySelector('.communityOnlineUsers')?.children.length).toBe(0);
    expect(host.querySelector('.communityOfflineDot')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('input')?.checked).toBe(true);
    expect(communityFetch).toHaveBeenCalledWith('/presence/preference', {
        method: 'PUT', body: JSON.stringify({ visible: false })
    });
    panel.pause();
});

test('a stale presence read cannot relight the user after hiding', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const me = { id: 'self', name: 'Self', presenceVisible: true };
    let release: ((value: typeof me) => void) | undefined;
    const stale = new Promise<typeof me>(resolve => {
        release = resolve;
    });
    let reads = 0;
    vi.mocked(communityFetch).mockImplementation(async path => {
        if (path === '/me') {
            reads++;
            return reads === 1 ? stale : { ...me, presenceVisible: false };
        }
        if (path === '/presence/preference') return { visible: false };
        return { users: [{ id: 'self', name: 'Self' }] };
    });
    const host = document.createElement('aside');
    document.body.append(host);
    const panel = new OnlinePanel(host);
    panel.active = true;
    panel.me = { ...me };
    panel.renderUsers([{ id: 'self', name: 'Self' }]);
    const reading = panel.refresh();
    await panel.setInvisible(true);
    release?.(me);
    await reading;
    await vi.waitFor(() => expect(host.querySelector('.communityOnlineCount')?.textContent).toBe('0'));
    expect(host.querySelector<HTMLInputElement>('input')?.checked).toBe(true);
    panel.pause();
});
