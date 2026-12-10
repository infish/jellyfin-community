import modern from 'dompurify';
import legacy from 'dompurify-legacy';

// DOMPurify 3 throws "Illegal invocation" on very old TV browsers (Chromium 38,
// LG webOS 3.x), which breaks title pages. Those browsers get DOMPurify 2.5.9,
// the version stock Jellyfin 12.0 ships; every other browser keeps 3.x.
export function pickDOMPurify(candidate, fallback) {
    try {
        candidate.sanitize('<b>ok</b>');
        return candidate;
    } catch {
        return fallback;
    }
}

/** @type {typeof modern} */
const DOMPurify = pickDOMPurify(modern, legacy);

export default DOMPurify;
