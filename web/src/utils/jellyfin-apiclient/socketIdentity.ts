import type { Api } from '@jellyfin/sdk';

const SOCKET_PATH = 'socket';

/**
 * Adds this app's name and device ID to the address of the live connection (WebSocket).
 *
 * Every normal request carries them in its Authorization header, but a WebSocket can't send one.
 * Jellyfin then uses the device ID saved at sign-in. If the app's ID has changed since, Jellyfin
 * sees two devices: Watch Together adds the one making requests to a group, while the news about
 * the group goes to the other. The app never shows that it joined, and can't leave.
 *
 * The gateway (deploy/Caddyfile) turns these values into the missing Authorization header.
 */
export function identifySocket(api: Api): Api {
    const getUri = api.getUri.bind(api);
    api.getUri = (url, params) => getUri(url, url === SOCKET_PATH ? {
        ...params,
        // Encoded like in the Authorization header, where Jellyfin decodes them.
        client: encodeURIComponent(api.clientInfo.name),
        deviceId: encodeURIComponent(api.deviceInfo.id)
    } : params);
    return api;
}
