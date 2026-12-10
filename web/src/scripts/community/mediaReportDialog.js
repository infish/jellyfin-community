import { communityFetch, createId } from './api';
import { householdFeaturesEnabled } from './clientCompatibility';
import './community.scss';
import './mediaReports.scss';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 3;

export function canReportMedia(item) {
    return householdFeaturesEnabled() && ['Movie', 'Episode'].includes(item?.Type)
        && typeof window.HTMLDialogElement?.prototype.showModal === 'function';
}

function encodeImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('Could not read the screenshot.'));
        reader.readAsDataURL(file);
    });
}

export function showMediaReport(item) {
    const dialog = document.createElement('dialog');
    dialog.className = 'mediaReportDialog';
    dialog.setAttribute('aria-labelledby', 'mediaReportTitle');
    dialog.innerHTML = `
        <header class="mediaReportHeading">
            <h2 id="mediaReportTitle">Report a problem</h2>
            <button class="mediaReportClose" type="button" aria-label="Close report">×</button>
        </header>
        <p class="mediaReportItem"></p>
        <form>
            <label for="mediaReportMessage">What went wrong?</label>
            <textarea id="mediaReportMessage" rows="4" maxlength="2000" required></textarea>
            <ul class="mediaReportPreviews" aria-label="Attached screenshots"></ul>
            <p class="mediaReportError" role="alert"></p>
            <input type="file" hidden multiple>
            <div class="mediaReportActions">
                <button class="communityAction mediaReportAttach" type="button" title="Choose a file or paste with Ctrl+V">Attach screenshot</button>
                <button class="communityAction mediaReportSend" type="submit">Send</button>
            </div>
        </form>`;
    const title = item.Type === 'Episode' ? [item.SeriesName, item.Name].filter(Boolean).join(' · ')
        : [item.Name, item.ProductionYear ? `(${item.ProductionYear})` : ''].filter(Boolean).join(' ');
    dialog.querySelector('.mediaReportItem').textContent = title;
    const message = dialog.querySelector('textarea');
    const attachmentInput = dialog.querySelector('input');
    attachmentInput.accept = IMAGE_TYPES.join(',');
    const attach = dialog.querySelector('.mediaReportAttach');
    const send = dialog.querySelector('.mediaReportSend');
    const close = dialog.querySelector('.mediaReportClose');
    const error = dialog.querySelector('.mediaReportError');
    const previews = dialog.querySelector('.mediaReportPreviews');
    const form = dialog.querySelector('form');
    const screenshots = new Map();
    const id = createId();
    let sending = false;

    function addImages(files) {
        if (sending) return;
        error.textContent = '';
        for (const file of files) {
            if (!IMAGE_TYPES.includes(file.type) || !file.size || file.size > MAX_IMAGE_BYTES) {
                error.textContent = 'Choose PNG, JPEG or WebP images up to 5 MB each.';
                continue;
            }
            if (screenshots.size >= MAX_ATTACHMENTS) {
                error.textContent = 'Attach up to three screenshots.';
                break;
            }
            const url = URL.createObjectURL(file);
            const preview = document.createElement('li');
            const image = document.createElement('img');
            image.alt = file.name || 'Pasted screenshot';
            image.src = url;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '×';
            remove.setAttribute('aria-label', `Remove ${image.alt}`);
            remove.addEventListener('click', () => {
                if (sending) return;
                screenshots.delete(url);
                URL.revokeObjectURL(url);
                preview.remove();
                error.textContent = '';
                attach.focus();
            });
            screenshots.set(url, file);
            preview.append(image, remove);
            previews.append(preview);
        }
    }

    attach.addEventListener('click', () => attachmentInput.click());
    attachmentInput.addEventListener('change', () => {
        addImages(attachmentInput.files);
        attachmentInput.value = '';
    });
    dialog.addEventListener('paste', event => {
        const clipboard = event.clipboardData;
        const files = [...(clipboard?.files || [])];
        if (!files.length) {
            for (const entry of clipboard?.items || []) {
                const file = entry.kind === 'file' ? entry.getAsFile() : null;
                if (file) files.push(file);
            }
        }
        const images = files.filter(file => file.type.startsWith('image/'));
        if (!images.length) return;
        event.preventDefault();
        addImages(images);
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => {
        if (sending) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
        screenshots.forEach((_, url) => URL.revokeObjectURL(url));
        dialog.remove();
    }, { once: true });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (sending) return;
        const description = message.value.trim();
        if (!description) {
            error.textContent = 'Describe the problem before sending.';
            message.focus();
            return;
        }
        sending = true;
        send.disabled = true;
        attach.disabled = true;
        close.disabled = true;
        message.readOnly = true;
        send.textContent = 'Sending…';
        error.textContent = '';
        try {
            await communityFetch('/reports', {
                method: 'POST',
                body: JSON.stringify({
                    id,
                    itemId: item.Id,
                    message: description,
                    screenshots: await Promise.all([...screenshots.values()].map(encodeImage))
                })
            });
            const status = document.createElement('div');
            status.className = 'mediaReportSent';
            status.textContent = 'Report sent. Follow it in My reports.';
            status.setAttribute('role', 'status');
            document.body.append(status);
            window.setTimeout(() => status.remove(), 3500);
            dialog.close();
        } catch (failure) {
            error.textContent = failure.message;
        } finally {
            sending = false;
            send.disabled = false;
            attach.disabled = false;
            close.disabled = false;
            message.readOnly = false;
            send.textContent = 'Send';
        }
    });
    document.body.append(dialog);
    dialog.showModal();
    message.focus();
    return dialog;
}
