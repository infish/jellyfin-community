import { householdFeaturesEnabled } from './clientCompatibility';
import { communityFetch, createId } from './api';
import './community.scss';
import { updateOnline, openChat, action } from './socialWidgets';
import { initializeChat } from './chat';

/* eslint-disable @stylistic/max-statements-per-line */

let timer;
let pollTimer;
let sessionId;
let button;
let dialog;
let pollRevision = 0;

function getSessionId() {
    if (!sessionId) {
        sessionId = sessionStorage.getItem('communityPresenceSession') || createId();
        sessionStorage.setItem('communityPresenceSession', sessionId);
    }
    return sessionId;
}

export async function heartbeat() {
    if (!householdFeaturesEnabled()) return;
    if (document.visibilityState !== 'visible') return;
    try {
        await communityFetch('/presence/heartbeat', { method: 'PUT', body: JSON.stringify({ sessionId: getSessionId() }) });
    } catch (error) {
        console.debug('Community presence unavailable', error);
    }
}

function renderUsers(users) {
    const list = dialog?.querySelector('.communityPresenceList');
    if (!list) return;
    list.innerHTML = '';
    list.append(...users.map(user => {
        const row = document.createElement('li');
        const avatar = document.createElement('span');
        avatar.className = 'communityInitials';
        avatar.textContent = user.name.trim().slice(0, 1).toUpperCase() || '?';
        const name = document.createElement('span');
        name.textContent = user.name;
        row.append(avatar, name, action('Message', () => { dialog.close(); openChat(user); }));
        return row;
    }));
    if (!users.length) {
        const empty = document.createElement('li');
        empty.textContent = 'Nobody is visible right now';
        list.append(empty);
    }
}

async function poll() {
    if (document.visibilityState !== 'visible') return;
    const revision = ++pollRevision;
    try {
        const { users } = await communityFetch('/presence');
        if (revision !== pollRevision) return;
        updateOnline(users);
        button?.classList.remove('communityUnavailable');
        if (button) {
            button.querySelector('.communityPresenceCount').textContent = String(users.length);
            button.setAttribute('aria-label', `Online in this web client: ${users.length}`);
            button.title = `Online in this web client: ${users.length}`;
        }
        renderUsers(users);
    } catch {
        if (revision !== pollRevision) return;
        updateOnline([]);
        button?.classList.add('communityUnavailable');
        if (button) {
            button.querySelector('.communityPresenceCount').textContent = '?';
            button.setAttribute('aria-label', 'Online presence unavailable');
        }
    }
}

function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'communityPresenceDialog';
    dialog.innerHTML = '<form method="dialog"><button class="communityDialogClose" aria-label="Close">×</button><h2>Online in this web client</h2><ul class="communityPresenceList"></ul><a href="#/community">Open Community</a></form>';
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
    return dialog;
}

function visibilityChanged() {
    if (document.visibilityState === 'visible') {
        void heartbeat();
        void poll();
    }
}

export function initializePresence(headerButton) {
    if (!householdFeaturesEnabled()) return;
    initializeChat();
    if (button === headerButton) return;
    button = headerButton;
    button.addEventListener('click', () => { ensureDialog().showModal(); void poll(); });
    clearInterval(timer);
    clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', visibilityChanged);
    document.addEventListener('visibilitychange', visibilityChanged);
    document.removeEventListener('communitypresencechange', poll);
    document.addEventListener('communitypresencechange', poll);
    void heartbeat();
    void poll();
    timer = setInterval(heartbeat, 30_000);
    pollTimer = setInterval(poll, 5_000);
}

/* eslint-enable @stylistic/max-statements-per-line */
