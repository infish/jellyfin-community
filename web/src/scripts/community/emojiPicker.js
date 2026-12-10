import { renderEmojiText } from './emojiDisplay';

export const FACES = [
    ['😀', 'Grinning face'], ['😃', 'Happy face'], ['😄', 'Smiling face'], ['😁', 'Beaming face'],
    ['😆', 'Laughing face'], ['😅', 'Smiling with sweat'], ['😂', 'Tears of joy'], ['🤣', 'Rolling with laughter'],
    ['🙂', 'Slight smile'], ['🙃', 'Upside-down face'], ['😉', 'Winking face'], ['😊', 'Blushing smile'],
    ['😇', 'Smiling with halo'], ['🥰', 'Smiling with hearts'], ['😍', 'Heart eyes'], ['😘', 'Blowing a kiss'],
    ['😋', 'Savoring food'], ['😛', 'Tongue out'], ['😎', 'Sunglasses'], ['🤔', 'Thinking face'],
    ['😐', 'Neutral face'], ['🙄', 'Rolling eyes'], ['😢', 'Crying face'], ['😭', 'Loudly crying face'],
    ['😮', 'Surprised face'], ['😴', 'Sleeping face'], ['😬', 'Grimacing face'], ['😡', 'Angry face']
];
export const EXTRAS = [['🇮🇱', 'Israel flag'], ['🧃', 'Juice box']];

export function insertEmoji(input, emoji) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const value = input.value.slice(0, start) + emoji + input.value.slice(end);
    if ([...value].length > 500) return false;
    input.value = value;
    input.focus();
    input.setSelectionRange(start + emoji.length, start + emoji.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

export class EmojiPicker {
    constructor(view, onError) {
        this.input = view.querySelector('textarea');
        this.toggle = view.querySelector('.communityEmojiToggle');
        this.panel = view.querySelector('.communityEmojiPicker');
        this.toggleClick = () => this.setOpen(this.panel.hidden);
        this.escape = event => {
            if (event.key === 'Escape') {
                this.close();
                this.toggle.focus();
            }
        };
        this.outside = event => {
            if (!this.panel.contains(event.target) && !this.toggle.contains(event.target)) this.close();
        };
        [['Faces', FACES], ['Extras', EXTRAS]].forEach(([name, emojis]) => {
            const heading = document.createElement('h3');
            heading.textContent = name;
            const grid = document.createElement('div');
            grid.className = 'communityEmojiGrid';
            emojis.forEach(([emoji, label]) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'communityEmojiChoice';
                renderEmojiText(button, emoji);
                button.title = label;
                button.setAttribute('aria-label', label);
                button.addEventListener('click', () => {
                    if (!insertEmoji(this.input, emoji)) onError('Your message is limited to 500 characters.');
                });
                grid.appendChild(button);
            });
            this.panel.append(heading, grid);
        });
        this.toggle.addEventListener('click', this.toggleClick);
    }

    setOpen(open) {
        this.close();
        if (!open) return;
        this.panel.hidden = false;
        this.toggle.setAttribute('aria-expanded', 'true');
        document.addEventListener('keydown', this.escape);
        document.addEventListener('pointerdown', this.outside);
    }

    close() {
        this.panel.hidden = true;
        this.toggle.setAttribute('aria-expanded', 'false');
        document.removeEventListener('keydown', this.escape);
        document.removeEventListener('pointerdown', this.outside);
    }

    destroy() {
        this.close();
        this.toggle.removeEventListener('click', this.toggleClick);
    }
}
