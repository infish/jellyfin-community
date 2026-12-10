import { communityFetch } from './api';

const POLL_MS = 60_000;
const listeners = new Set();
let summary = { unread: 0, open: null };
let timer = null;
let pending = null;

function publish(next) {
    summary = next;
    listeners.forEach(listener => { listener(summary); });
}

export function refreshReportsSummary() {
    if (pending) return pending;
    pending = communityFetch('/reports/summary')
        .then(data => publish({ unread: Number(data.unread) || 0, open: typeof data.open === 'number' ? data.open : null }))
        .catch(() => { /* Keep the last known counts while signed out or offline. */ })
        .finally(() => { pending = null; });
    return pending;
}

function onVisible() {
    if (document.visibilityState === 'visible') refreshReportsSummary();
}

/** Call after a report changes so every badge refreshes right away. */
export function notifyReportsChanged() {
    if (listeners.size) refreshReportsSummary();
}

/**
 * Subscribe to report counts. One shared poll runs while anything is subscribed.
 * @param {(summary: {unread: number, open: number|null}) => void} listener
 * @returns {() => void} Unsubscribe.
 */
export function subscribeReportsSummary(listener) {
    listeners.add(listener);
    listener(summary);
    if (listeners.size === 1) {
        refreshReportsSummary();
        timer = window.setInterval(() => {
            if (document.visibilityState !== 'hidden') refreshReportsSummary();
        }, POLL_MS);
        document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
        listeners.delete(listener);
        if (!listeners.size) {
            window.clearInterval(timer);
            timer = null;
            document.removeEventListener('visibilitychange', onVisible);
        }
    };
}
