import { expect, test } from 'vitest';
import { insertEmoji } from './emojiPicker';

test('emoji insertion replaces the selection and restores the cursor', () => {
    const input = document.createElement('textarea');
    input.value = 'hello world';
    input.setSelectionRange(6, 11);
    expect(insertEmoji(input, '🧃')).toBe(true);
    expect(input.value).toBe('hello 🧃');
    expect(input.selectionStart).toBe(8);
});

test('the limit counts Unicode code points instead of UTF-16 units', () => {
    const input = document.createElement('textarea');
    input.value = '😀'.repeat(499);
    input.setSelectionRange(input.value.length, input.value.length);
    expect(insertEmoji(input, '🧃')).toBe(true);
    expect([...input.value]).toHaveLength(500);
    expect(insertEmoji(input, '😀')).toBe(false);
    expect([...input.value]).toHaveLength(500);
});

test('the two-code-point flag cannot push the message past the limit', () => {
    const input = document.createElement('textarea');
    input.value = 'a'.repeat(499);
    input.setSelectionRange(499, 499);
    expect(insertEmoji(input, '🇮🇱')).toBe(false);
    expect(input.value).toHaveLength(499);
});
