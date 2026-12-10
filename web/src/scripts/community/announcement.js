import { householdFeaturesEnabled } from './clientCompatibility';
import { communityFetch, communityImage } from './api';
import './community.scss';

/* eslint-disable @stylistic/max-statements-per-line */

let pending = null;
let dialog = null;

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * Builds the popup. Text is always inserted as plain text.
 * @param {{id: string, title: string, body: string, closeLabel?: string, images?: Array<string|Blob>,
 *   button: {label: string, path: string}|null}} announcement
 * @param {{onClose: () => void, preview?: boolean}} options
 */
export function announcementDialog(announcement, { onClose, preview = false }) {
    const root = element('dialog', 'communityAnnouncementDialog');
    root.setAttribute('aria-labelledby', 'communityAnnouncementTitle');
    const title = element('h2', '', announcement.title);
    title.id = 'communityAnnouncementTitle';
    const body = element('p', 'communityAnnouncementBody', announcement.body);
    const images = element('div', 'communityAnnouncementImages');
    const objectUrls = [];
    for (const source of announcement.images || []) {
        const image = element('img');
        image.alt = '';
        image.decoding = 'async';
        images.append(image);
        if (source instanceof Blob) {
            image.src = URL.createObjectURL(source);
            objectUrls.push(image.src);
        } else {
            communityImage(source.replace(/^\/api\/community/, ''))
                .then(blob => {
                    image.src = URL.createObjectURL(blob);
                    objectUrls.push(image.src);
                })
                .catch(() => image.remove());
        }
    }
    const buttons = element('div', 'communityAnnouncementButtons');
    const close = element('button', 'communityAnnouncementClose', announcement.closeLabel || 'Got it');
    close.type = 'button';
    close.addEventListener('click', () => root.close());
    if (announcement.button) {
        const go = element('button', 'communityAnnouncementGo', announcement.button.label);
        go.type = 'button';
        go.addEventListener('click', () => {
            root.close();
            if (!preview) window.location.hash = announcement.button.path.slice(1);
        });
        buttons.append(close, go);
    } else {
        buttons.append(close);
    }
    if (preview) root.append(element('p', 'communityAnnouncementBadge', 'Preview'));
    root.append(title, body);
    if (images.childElementCount) root.append(images);
    root.append(buttons);
    root.addEventListener('click', event => { if (event.target === root) root.close(); });
    root.addEventListener('close', () => {
        for (const url of objectUrls) URL.revokeObjectURL(url);
        root.remove();
        onClose();
    }, { once: true });
    return root;
}

/** Shows the oldest announcement this person has not seen yet, then the next ones in turn. Safe to call on every home visit. */
export function showAnnouncementOnce() {
    if (!householdFeaturesEnabled() || pending || dialog) return pending;
    pending = (async () => {
        try {
            const { announcement } = await communityFetch('/announcements/current');
            if (!announcement || dialog) return;
            const page = window.location.hash;
            dialog = announcementDialog(announcement, {
                onClose: () => {
                    dialog = null;
                    communityFetch(`/announcements/${encodeURIComponent(announcement.id)}/dismiss`, { method: 'PUT' })
                        // Several can be waiting: show the next one straight away, unless its button took them elsewhere.
                        .then(() => { if (window.location.hash === page) return showAnnouncementOnce(); })
                        .catch(error => console.debug('Could not save announcement dismissal', error));
                }
            });
            document.body.append(dialog);
            dialog.showModal();
        } catch (error) {
            console.debug('Community announcement unavailable', error);
        } finally {
            pending = null;
        }
    })();
    return pending;
}

/* eslint-enable @stylistic/max-statements-per-line */
