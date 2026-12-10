import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    remove: vi.fn(() => Promise.resolve()),
    toast: vi.fn(),
    alert: vi.fn(() => Promise.resolve()),
    trigger: vi.fn()
}));
vi.mock('lib/jellyfin-apiclient', () => ({ ServerConnections: { getApi: () => 'api' } }));
vi.mock('../removeFromContinueWatching', () => ({ removeFromContinueWatching: mocks.remove }));
vi.mock('../toast/toast', () => ({ default: mocks.toast }));
vi.mock('../alert', () => ({ default: mocks.alert }));
vi.mock('../confirm/confirm', () => ({ default: vi.fn() }));
vi.mock('../../lib/globalize', () => ({ default: { translate: (key: string) => key } }));
vi.mock('utils/events', () => ({ default: { trigger: mocks.trigger, on: vi.fn(), off: vi.fn() } }));
vi.mock('../../scripts/browser', () => ({ default: {} }));
vi.mock('../apphost', () => ({ appHost: { supports: () => false } }));
vi.mock('../loading/loading', () => ({ default: {} }));
vi.mock('../itemHelper', () => ({ default: {} }));
vi.mock('../../scripts/datetime', () => ({ default: {} }));
vi.mock('./multiSelect.scss', () => ({}));

import { removeAllFromContinueWatching } from './multiSelect';

const apiClient = { serverId: () => 'server', getCurrentUserId: () => 'alice' };
afterEach(() => vi.clearAllMocks());

test('clears the resume point of every selected item for the current user, then refreshes', async () => {
    await removeAllFromContinueWatching(apiClient, ['a', 'b']);
    expect(mocks.remove.mock.calls).toEqual([['api', 'a', 'alice'], ['api', 'b', 'alice']]);
    expect(mocks.toast).toHaveBeenCalledWith('RemovedFromContinueWatching');
    expect(mocks.trigger).toHaveBeenCalledWith(document, 'REFRESH_NEEDED');
});

test('a failure shows an error, skips the success toast and still refreshes', async () => {
    mocks.remove.mockRejectedValueOnce(new Error('Access denied'));
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    await removeAllFromContinueWatching(apiClient, ['a', 'b']);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalled();
    expect(mocks.trigger).toHaveBeenCalledWith(document, 'REFRESH_NEEDED');
});
