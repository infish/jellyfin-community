import { communityFetch } from './api';
import { announcementDialog } from './announcement';

/* eslint-disable @stylistic/max-statements-per-line, no-void */

const BUTTONS = {
    none: 'No button',
    'my-reports': 'Show me → My reports',
    community: 'Open Community',
    'request-media': 'Request a title'
};
const BUTTON_LABELS = { 'my-reports': 'Show me', community: 'Open Community', 'request-media': 'Request a title' };
const BUTTON_PATHS = { 'my-reports': '#/my-reports', community: '#/community', 'request-media': '#/request-media' };

export const SUGGESTED_ANNOUNCEMENT = {
    title: 'Novinka: nahlaste problém s filmem nebo dílem',
    body: 'Nejdou titulky, je špatný zvuk nebo se video nepřehraje? Dejte mi vědět přímo tady:\n\n1. Otevřete film nebo díl a klikněte na vlaječku.\n2. Napište, co je špatně, a klikněte na „Send“.\n\nAž odpovím, uvidíte to pod tlačítkem „Moje hlášení“ níže, nebo nahoře v liště („My reports“).',
    action: 'my-reports',
    buttonLabel: 'Moje hlášení',
    closeLabel: 'Rozumím'
};
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function readBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.readAsDataURL(file);
    });
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** Admin-only panel on the Community page for the one-time "What's new" popup. */
export class AnnouncementAdmin {
    constructor(container) {
        this.container = container;
        this.data = null;
    }

    async load() {
        try {
            this.data = await communityFetch('/announcements/admin');
            this.render();
        } catch (error) {
            this.show([element('p', 'communityError', error.message)]);
        }
    }

    show(nodes) {
        this.container.innerHTML = '';
        this.container.append(...nodes);
    }

    render() {
        const { announcement, people } = this.data;
        const heading = element('h2', '', "What's new popup");
        const intro = element('p', 'communityMuted', 'Everyone sees this once, the next time they open the home screen. Publishing a new one adds it to the queue: people who missed earlier ones see those first, one after the other.');
        const parts = [heading, intro];
        if (announcement) parts.push(this.renderCurrent(announcement, people));
        parts.push(this.renderForm(announcement));
        this.show(parts);
    }

    renderCurrent(announcement, people) {
        const box = element('div', 'communityAnnouncementCurrent');
        const seen = people.filter(person => person.seen);
        const waiting = people.filter(person => !person.seen);
        box.append(
            element('p', '', `Showing now: “${announcement.title}”`),
            element('p', 'communityMuted', `Seen by ${seen.length} of ${people.length} people who have used this web app.`)
        );
        if (waiting.length) box.append(element('p', 'communityMuted', `Not seen yet: ${waiting.map(person => person.name).join(', ')}`));
        const stop = element('button', 'communityAction', 'Stop showing it');
        stop.type = 'button';
        stop.addEventListener('click', () => void this.end(announcement.id));
        box.append(stop);
        return box;
    }

    renderForm(current) {
        const form = element('form', 'communityAnnouncementForm');
        const draft = current ? {
            title: current.title, body: current.body, action: current.button?.action || 'none',
            buttonLabel: current.button?.label || '', closeLabel: current.closeLabel || ''
        } : SUGGESTED_ANNOUNCEMENT;
        const title = element('input');
        title.name = 'title'; title.maxLength = 80; title.required = true; title.value = draft.title; title.id = 'communityAnnouncementTitleInput';
        const body = element('textarea');
        body.name = 'body'; body.maxLength = 600; body.required = true; body.rows = 4; body.value = draft.body; body.id = 'communityAnnouncementBodyInput';
        const action = element('select');
        action.name = 'action'; action.id = 'communityAnnouncementActionInput';
        for (const [value, label] of Object.entries(BUTTONS)) {
            const option = element('option', '', label);
            option.value = value;
            option.selected = value === draft.action;
            action.append(option);
        }
        const buttonLabel = element('input');
        buttonLabel.name = 'buttonLabel'; buttonLabel.maxLength = 30; buttonLabel.value = draft.buttonLabel || ''; buttonLabel.id = 'communityAnnouncementButtonLabelInput';
        buttonLabel.placeholder = 'Default: Show me';
        const closeLabel = element('input');
        closeLabel.name = 'closeLabel'; closeLabel.maxLength = 30; closeLabel.value = draft.closeLabel || ''; closeLabel.id = 'communityAnnouncementCloseLabelInput';
        closeLabel.placeholder = 'Default: Got it';
        const images = element('input');
        images.type = 'file'; images.name = 'images'; images.multiple = true; images.accept = 'image/png,image/jpeg,image/webp';
        images.id = 'communityAnnouncementImagesInput';
        const imageHelp = element('p', 'communityMuted', `Up to ${MAX_IMAGES} screenshots, 2 MB each. They show under the message in this order.`);
        const label = (input, text) => { const node = element('label', '', text); node.htmlFor = input.id; return node; };
        const status = element('p', 'communityError');
        status.setAttribute('role', 'status');
        const preview = element('button', 'communityAction', 'Preview');
        preview.type = 'button';
        const chosenImages = () => {
            const files = [...images.files];
            if (files.length > MAX_IMAGES) throw new Error(`Choose up to ${MAX_IMAGES} images.`);
            const large = files.find(file => file.size > MAX_IMAGE_BYTES);
            if (large) throw new Error(`${large.name} is larger than 2 MB.`);
            return files;
        };
        preview.addEventListener('click', () => {
            const value = action.value;
            let files;
            try { files = chosenImages(); status.textContent = ''; } catch (error) { status.textContent = error.message; return; }
            const popup = announcementDialog({
                id: 'preview', title: title.value.trim() || 'Title', body: body.value.trim() || 'Message',
                closeLabel: closeLabel.value.trim() || 'Got it', images: files,
                button: BUTTON_LABELS[value] ? { label: buttonLabel.value.trim() || BUTTON_LABELS[value], path: BUTTON_PATHS[value] } : null
            }, { onClose: () => { /* nothing to save for a preview */ }, preview: true });
            document.body.append(popup);
            popup.showModal();
        });
        const publish = element('button', 'raised button-submit emby-button', current ? 'Publish as new (everyone sees it again)' : 'Publish');
        publish.type = 'submit';
        form.addEventListener('submit', event => {
            event.preventDefault();
            void (async () => {
                let encoded;
                try { encoded = await Promise.all(chosenImages().map(readBase64)); } catch (error) { status.textContent = error.message; return; }
                await this.publish({
                    title: title.value, body: body.value, action: action.value,
                    buttonLabel: buttonLabel.value, closeLabel: closeLabel.value, images: encoded
                }, status);
            })();
        });
        const buttons = element('div', 'communityAnnouncementButtons');
        buttons.append(preview, publish);
        form.append(label(title, 'Title'), title, label(body, 'Message'), body, label(images, 'Screenshots'), images, imageHelp,
            label(action, 'Button'), action, label(buttonLabel, 'Button text'), buttonLabel,
            label(closeLabel, 'Close button text'), closeLabel, buttons, status);
        return form;
    }

    async publish(payload, status) {
        if (this.busy) return;
        this.busy = true;
        status.textContent = '';
        try {
            await communityFetch('/announcements', { method: 'POST', body: JSON.stringify(payload) });
            await this.load();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            this.busy = false;
        }
    }

    async end(id) {
        try {
            await communityFetch(`/announcements/${encodeURIComponent(id)}/end`, { method: 'POST' });
            await this.load();
        } catch (error) {
            this.container.append(element('p', 'communityError', error.message));
        }
    }
}

/* eslint-enable @stylistic/max-statements-per-line, no-void */
