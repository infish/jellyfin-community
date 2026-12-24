import { Jellyfin } from '@jellyfin/sdk';
import { describe, expect, it } from 'vitest';

import { identifySocket } from './socketIdentity';

const createApi = () => identifySocket(new Jellyfin({
    clientInfo: { name: 'Jellyfin Web', version: '1' },
    deviceInfo: { name: 'Firefox', id: 'a+b=' }
}).createApi('https://server/base', 'token'));

describe('identifySocket()', () => {
    it('adds the app name and device ID, encoded as in the Authorization header', () => {
        const url = new URL(createApi().getUri('socket', { ApiKey: 'token' }));
        expect(url.pathname).toBe('/base/socket');
        expect(url.searchParams.get('ApiKey')).toBe('token');
        expect(url.searchParams.get('client')).toBe('Jellyfin%20Web');
        expect(url.searchParams.get('deviceId')).toBe('a%2Bb%3D');
    });

    it('uses the current device ID after an update', () => {
        const api = createApi();
        api.update({ deviceInfo: { name: 'Firefox', id: 'new' } });
        expect(new URL(api.getUri('socket')).searchParams.get('deviceId')).toBe('new');
    });

    it('leaves other addresses alone', () => {
        expect(createApi().getUri('/Items', { limit: 1 })).toBe('https://server/base/Items?limit=1');
    });
});
