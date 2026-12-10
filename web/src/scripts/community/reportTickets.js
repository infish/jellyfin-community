import { communityFetch, communityImage } from './api';
import { notifyReportsChanged } from './reportsSummary';

const STATUS_LABELS = {
    admin: { open: 'Open', waiting: 'Waiting on reporter', fixed: 'Fixed', closed: 'Closed' },
    mine: { open: 'Open', waiting: 'Needs your reply', fixed: 'Fixed', closed: 'Closed' }
};

// Action labels, and whether a message is required, per role.
const ACTIONS = {
    admin: {
        reply: { label: 'Reply', message: true },
        ask: { label: 'Ask a question', message: true },
        fixed: { label: 'Mark fixed' },
        close: { label: 'Close' },
        reopen: { label: 'Reopen' },
        cancel: { label: 'Cancel report' }
    },
    mine: {
        reply: { label: 'Reply', message: true },
        cancel: { label: 'Cancel report' },
        reopen: { label: 'Still broken? Reopen', message: true }
    }
};

const EVENT_TEXT = {
    reply: 'replied',
    ask: 'asked a question',
    fixed: 'marked this fixed',
    close: 'closed this',
    reopen: 'reopened this',
    cancel: 'cancelled this report'
};

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

export function statusLabel(mode, status) {
    return STATUS_LABELS[mode][status] || status;
}

export function detailsHref(itemId, serverId) {
    const params = new URLSearchParams({ id: itemId });
    if (serverId) params.set('serverId', serverId);
    return `#/details?${params}`;
}

export class ReportTickets {
    /**
     * @param {HTMLElement} view The page element.
     * @param {'admin'|'mine'} mode Admin inbox or the reporter's own reports.
     * @param {() => string|undefined} serverId Current server ID, for media links.
     */
    constructor(view, mode, serverId) {
        this.mode = mode;
        this.serverId = serverId;
        this.list = view.querySelector('.mediaReportsList');
        this.status = view.querySelector('.mediaReportsStatus');
        this.more = view.querySelector('.mediaReportsMore');
        this.filter = view.querySelector('.mediaReportsFilter');
        this.more.addEventListener('click', () => this.load());
        this.filter?.addEventListener('change', () => this.reset());
        view.addEventListener('viewshow', () => this.reset());
        view.addEventListener('viewhide', () => this.leave());
        view.addEventListener('viewdestroy', () => this.leave());
    }

    reset() {
        this.leave();
        this.abort = new AbortController();
        this.urls = new Set();
        this.cursor = null;
        this.list.replaceChildren();
        const signal = this.abort.signal;
        const observer = new IntersectionObserver(entries => {
            if (signal.aborted) return;
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                observer.unobserve(entry.target);
                this.loadScreenshot(entry.target);
            }
        }, { rootMargin: '300px' });
        this.observer = observer;
        this.load();
    }

    leave() {
        this.abort?.abort();
        this.observer?.disconnect();
        this.urls?.forEach(url => { URL.revokeObjectURL(url); });
        this.urls?.clear();
    }

    async loadScreenshot(container) {
        const signal = this.abort.signal;
        try {
            const blob = await communityImage(container.dataset.path, signal);
            if (signal.aborted) return;
            const url = URL.createObjectURL(blob);
            this.urls.add(url);
            const link = document.createElement('a');
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            const image = document.createElement('img');
            image.src = url;
            image.alt = container.dataset.label;
            link.append(image);
            container.replaceWith(link);
        } catch {
            if (!signal.aborted) container.textContent = 'Screenshot unavailable.';
        }
    }

    statusChip(report) {
        const chip = element('span', `mediaReportsStatusChip mediaReportsStatus-${report.status}`, statusLabel(this.mode, report.status));
        return chip;
    }

    card(report) {
        const card = element('article', 'mediaReportsCard');
        card.dataset.id = report.id;
        const heading = element('h2');
        const link = element('a', null, report.itemTitle);
        link.href = detailsHref(report.itemId, this.serverId());
        heading.append(link, ' ', this.statusChip(report));
        if (report.unread && this.mode === 'mine') heading.append(' ', element('span', 'mediaReportsUnread', 'New reply'));
        const meta = element('p', 'communityMuted');
        const who = this.mode === 'admin' ? `${report.reporterName} · ` : '';
        meta.textContent = `${who}Sent ${new Date(report.createdAt).toLocaleString()}`;
        if (report.updatedAt && report.updatedAt !== report.createdAt) {
            meta.textContent += ` · Updated ${new Date(report.updatedAt).toLocaleString()}`;
        }
        const message = element('p', 'mediaReportsMessage', report.message);
        card.append(heading, meta, message);
        if (report.screenshotCount) {
            const shots = element('div', 'mediaReportsScreenshots');
            for (let index = 0; index < report.screenshotCount; index++) {
                const placeholder = element('span', null, `Loading screenshot ${index + 1}…`);
                placeholder.dataset.path = `/reports/${report.id}/screenshots/${index}`;
                placeholder.dataset.label = `Screenshot ${index + 1} for ${report.itemTitle}`;
                shots.append(placeholder);
                this.observer.observe(placeholder);
            }
            card.append(shots);
        } else if (report.screenshotsRemoved) {
            card.append(element('p', 'communityMuted', 'Screenshots were removed 30 days after this report closed.'));
        }
        const toggle = element('button', 'communityAction mediaReportsToggle',
            report.replyCount ? `Conversation (${report.replyCount})` : 'Open conversation');
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', 'false');
        const thread = element('section', 'mediaReportsThread');
        thread.hidden = true;
        thread.setAttribute('aria-label', `Conversation about ${report.itemTitle}`);
        toggle.addEventListener('click', () => {
            const opening = thread.hidden;
            thread.hidden = !opening;
            toggle.setAttribute('aria-expanded', String(opening));
            if (opening) this.openThread(card, thread);
        });
        card.append(toggle, thread);
        return card;
    }

    async openThread(card, thread) {
        const signal = this.abort.signal;
        thread.replaceChildren(element('p', 'communityMuted', 'Loading conversation…'));
        try {
            const ticket = await communityFetch(`/reports/${encodeURIComponent(card.dataset.id)}`, { signal });
            if (signal.aborted) return;
            this.renderThread(card, thread, ticket);
            if (this.mode === 'mine') {
                card.querySelector('.mediaReportsUnread')?.remove();
                notifyReportsChanged();
            }
        } catch (error) {
            if (!signal.aborted) thread.replaceChildren(element('p', 'communityError', error.message));
        }
    }

    renderThread(card, thread, ticket) {
        const events = element('ol', 'mediaReportsEvents');
        for (const event of ticket.events) {
            const entry = element('li', event.fromAdmin ? 'mediaReportsEvent mediaReportsEventAdmin' : 'mediaReportsEvent');
            const author = this.mode === 'mine' && event.fromAdmin ? `${event.authorName} (admin)` : event.authorName;
            const header = element('p', 'communityMuted', `${author} ${EVENT_TEXT[event.action] || 'updated this'}`);
            if (event.status && !['ask', 'fixed', 'close', 'reopen', 'cancel'].includes(event.action)) {
                header.textContent += ` · ${statusLabel(this.mode, event.status)}`;
            }
            header.append(' · ', element('time', null, new Date(event.createdAt).toLocaleString()));
            entry.append(header);
            if (event.body) entry.append(element('p', 'mediaReportsMessage', event.body));
            events.append(entry);
        }
        thread.replaceChildren();
        if (ticket.events.length) thread.append(events);
        else thread.append(element('p', 'communityMuted', 'No replies yet.'));

        const allowed = ticket.actions.filter(action => ACTIONS[this.mode][action]);
        if (!allowed.length) {
            if (this.mode === 'mine' && ticket.status === 'fixed') {
                thread.append(element('p', 'communityMuted', 'Still broken? Send a new report from the media page.'));
            }
            return;
        }
        const form = element('form', 'mediaReportsReply');
        const label = element('label', 'visually-hidden', 'Message');
        const textarea = element('textarea');
        textarea.id = `mediaReportsReply-${ticket.id}`;
        label.htmlFor = textarea.id;
        textarea.rows = 3;
        textarea.maxLength = 2000;
        textarea.placeholder = this.mode === 'admin' ? 'Write to the reporter (optional for status changes)' : 'Write a reply';
        const error = element('p', 'communityError');
        error.setAttribute('role', 'alert');
        const buttons = element('div', 'mediaReportActions');
        for (const action of allowed) {
            const button = element('button', 'communityAction', ACTIONS[this.mode][action].label);
            button.type = 'button';
            button.dataset.action = action;
            buttons.append(button);
        }
        form.append(label, textarea, error, buttons);
        form.addEventListener('submit', event => event.preventDefault());
        buttons.addEventListener('click', async event => {
            const button = event.target.closest('button[data-action]');
            if (!button || form.dataset.sending) return;
            const action = button.dataset.action;
            const message = textarea.value.trim();
            if (ACTIONS[this.mode][action].message && !message) {
                error.textContent = 'Write a message first.';
                textarea.focus();
                return;
            }
            form.dataset.sending = 'true';
            buttons.querySelectorAll('button').forEach(node => { node.disabled = true; });
            error.textContent = '';
            try {
                const result = await communityFetch(`/reports/${encodeURIComponent(ticket.id)}/updates`, {
                    method: 'POST',
                    body: JSON.stringify({ action, message: message || undefined }),
                    signal: this.abort.signal
                });
                card.querySelector('.mediaReportsStatusChip')?.replaceWith(this.statusChip(result));
                notifyReportsChanged();
                await this.openThread(card, thread);
            } catch (failure) {
                if (this.abort.signal.aborted) return;
                error.textContent = failure.message;
                buttons.querySelectorAll('button').forEach(node => { node.disabled = false; });
            } finally {
                delete form.dataset.sending;
            }
        });
        thread.append(form);
    }

    path() {
        const params = new URLSearchParams();
        if (this.cursor) params.set('cursor', this.cursor);
        if (this.mode === 'admin' && this.filter) params.set('status', this.filter.value);
        const query = params.toString();
        return `${this.mode === 'admin' ? '/reports' : '/reports/mine'}${query ? `?${query}` : ''}`;
    }

    async load() {
        const signal = this.abort.signal;
        this.more.disabled = true;
        this.status.textContent = 'Loading reports…';
        try {
            const data = await communityFetch(this.path(), { signal });
            if (signal.aborted) return;
            this.list.append(...data.items.map(report => this.card(report)));
            this.cursor = data.nextCursor;
            this.more.hidden = !this.cursor;
            this.more.textContent = 'Load more';
            let empty = 'No reports here.';
            if (this.mode === 'mine') empty = 'You have not reported any problems. Use Report on a movie or episode page.';
            this.status.textContent = this.list.childElementCount ? '' : empty;
        } catch (error) {
            if (signal.aborted) return;
            this.status.textContent = error.message;
            this.more.hidden = false;
            this.more.textContent = 'Retry';
        } finally {
            if (!signal.aborted) this.more.disabled = false;
        }
    }
}
