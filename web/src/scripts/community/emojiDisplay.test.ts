import { expect, test } from 'vitest';
import { renderEmojiText } from './emojiDisplay';

test('flags render as accessible vectors while message markup stays plain text', () => {
    const host = document.createElement('p');
    renderEmojiText(host, '<img onerror="alert(1)"> 🇮🇱 hello 🇮🇱 🧃');
    expect(host.querySelectorAll('svg[aria-label="Israel flag"]')).toHaveLength(2);
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toBe('<img onerror="alert(1)">  hello  🧃');
    renderEmojiText(host, 'plain');
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toBe('plain');
});
