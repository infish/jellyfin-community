import { afterEach, expect, test, vi } from 'vitest';
import { showMediaReport } from './mediaReportDialog';

const post = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communityFetch: post, createId: () => 'report-idempotency-key' }));
const dialogPrototype = HTMLDialogElement.prototype;
const originalMethods = Object.getOwnPropertyDescriptors(dialogPrototype);

afterEach(() => {
    for (const method of ['showModal', 'close']) {
        const original = originalMethods[method];
        if (original) Object.defineProperty(dialogPrototype, method, original);
        else Reflect.deleteProperty(dialogPrototype, method);
    }
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    post.mockReset();
});

test('reporting identifies the media and preserves file and pasted attachments on retry', async () => {
    Object.defineProperties(dialogPrototype, {
        showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
        close: {
            configurable: true,
            value(this: HTMLDialogElement) {
                this.open = false;
                this.dispatchEvent(new Event('close'));
            }
        }
    });
    let preview = 0;
    vi.stubGlobal('URL', { createObjectURL: () => `blob:test-${++preview}`, revokeObjectURL: vi.fn() });
    post.mockRejectedValueOnce(new Error('Try again later.')).mockResolvedValueOnce({ id: 'report-idempotency-key' });

    const dialog = showMediaReport({ Type: 'Movie', Id: 'movie-id', Name: 'Example', ProductionYear: 2021 });
    expect(dialog.querySelector('.mediaReportItem')?.textContent).toBe('Example (2021)');
    const picker = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
    const picked = new File(['picker'], 'picked.png', { type: 'image/png' });
    Object.defineProperty(picker, 'files', { value: [picked] });
    picker.dispatchEvent(new Event('change'));
    const pasted = new File(['paste'], 'clipboard.png', { type: 'image/png' });
    const paste = new Event('paste', { cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { files: [pasted] } });
    dialog.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(dialog.querySelectorAll('.mediaReportPreviews img')).toHaveLength(2);

    const message = dialog.querySelector('textarea')!;
    message.value = 'Subtitles drift.';
    const submit = () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    submit();
    await vi.waitFor(() => expect(dialog.querySelector('.mediaReportError')?.textContent).toBe('Try again later.'));
    expect(message.value).toBe('Subtitles drift.');
    expect(dialog.querySelectorAll('.mediaReportPreviews img')).toHaveLength(2);
    submit();
    await vi.waitFor(() => expect(document.querySelector('.mediaReportSent')?.textContent).toBe('Report sent. Follow it in My reports.'));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
    expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
        id: 'report-idempotency-key', itemId: 'movie-id', message: 'Subtitles drift.', screenshots: ['cGlja2Vy', 'cGFzdGU=']
    });
});
