import { communityFetch, messageAvatar } from 'scripts/community/api';
import { renderEmojiText } from 'scripts/community/emojiDisplay';
import { OnlinePanel } from 'scripts/community/online';
import { EmojiPicker } from 'scripts/community/emojiPicker';
import { AnnouncementAdmin } from 'scripts/community/announcementAdmin';
import { action, onlineDot, quotePreview, reactionBar, visibleMessageIds } from 'scripts/community/socialWidgets';
import 'scripts/community/community.scss';

/* eslint-disable @stylistic/max-statements-per-line, no-void, sonarjs/no-nested-template-literals */

export default class CommunityPage {
    constructor(view) {
        this.view = view;
        this.cursor = null;
        this.me = null;
        this.items = new Map();
        this.reply = null;
        this.replyHost = document.createElement('div');
        this.replyHost.className='communityBoardReply';
        view.querySelector('.communityComposer').prepend(this.replyHost);
        this.emojiPicker = new EmojiPicker(view, message => this.setError(message));
        view.addEventListener('viewhide', () => this.emojiPicker.close());
        this.online = new OnlinePanel(view.querySelector('.communityOnlinePanel'));
        view.addEventListener('viewhide', () => { this.online.pause(); clearInterval(this.refreshTimer); this.active=false; });
        view.addEventListener('viewshow', () => {
            this.syncPreference = event => { view.querySelector('.presencePreference').checked = event.detail.visible; };
            document.addEventListener('communitypresencechange', this.syncPreference);
        });
        view.addEventListener('viewhide', () => document.removeEventListener('communitypresencechange', this.syncPreference));
        this.show = () => void this.onResume();
        view.addEventListener('viewshow', this.show);
        this.submit = event => { event.preventDefault(); void this.post(); };
        this.input = event => {
            const length = [...event.target.value].length;
            view.querySelector('.communityCharacterCount').textContent = `${length} / 500`;
            event.target.setCustomValidity(length > 500 ? 'Your message is limited to 500 characters.' : '');
        };
        view.querySelector('.communityComposer').addEventListener('submit', this.submit);
        view.querySelector('textarea').addEventListener('input', this.input);
        view.querySelector('.communityLoadMore').addEventListener('click', () => void this.load(false));
        view.querySelector('.presencePreference').addEventListener('change', event => void this.setPresence(event.target.checked));
    }
    showAnnouncementAdmin() {
        const container = this.view.querySelector('.communityAnnouncementAdmin');
        container.classList.toggle('hide', !this.me?.isAdmin);
        if (!this.me?.isAdmin) return;
        this.announcementAdmin ??= new AnnouncementAdmin(container);
        void this.announcementAdmin.load();
    }
    setError(message = '') { this.view.querySelector('.communityError').textContent = message; }
    async onResume() {
        this.active=true;
        clearInterval(this.refreshTimer);
        this.refreshTimer=setInterval(()=>void this.refreshMessages(),5000);
        this.online.resume();
        try {
            this.me = await communityFetch('/me');
            this.view.querySelector('.presencePreference').checked = this.me.presenceVisible;
            this.showAnnouncementAdmin();
            await this.load(true);
        } catch (error) { this.setError(error.message); }
    }
    async setPresence(visible) {
        try { await communityFetch('/presence/preference', { method: 'PUT', body: JSON.stringify({ visible }) }); document.dispatchEvent(new CustomEvent('communitypresencechange', { detail: { visible } })); this.online.resume(); } catch (error) { this.setError(error.message); this.view.querySelector('.presencePreference').checked = !visible; }
    }
    renderMessage(message) {
        const li = document.createElement('li');
        li.className = 'communityMessage';
        li.dataset.messageId=message.id;
        const header = document.createElement('div');
        header.className = 'communityMessageHeader';
        const author = document.createElement('strong'); author.textContent = message.displayName;
        const time = document.createElement('time'); time.dateTime = new Date(message.createdAt).toISOString(); time.textContent = new Date(message.createdAt).toLocaleString();
        const body = document.createElement('p'); body.className = 'communityMessageBody'; renderEmojiText(body, message.body);
        header.append(messageAvatar(message), author, onlineDot(message.authorId), time);
        if (message.authorId === this.me?.id || this.me?.isAdmin) {
            const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'communityMessageDelete'; remove.textContent = 'Delete';
            remove.addEventListener('click', async () => { try { await communityFetch(`/messages/${message.id}`, { method: 'DELETE' }); li.remove(); } catch (error) { this.setError(error.message); } });
            header.append(remove);
        }
        li.append(header);
        if (message.reply) li.append(quotePreview(message.reply,id=>void this.jump(id)));
        li.append(body,action('Reply',()=> { this.reply=message; this.renderReply(); this.view.querySelector('textarea').focus(); }),reactionBar(message,'board',text=>this.setError(text)));
        return li;
    }
    async load(reset) {
        try {
            const data = await communityFetch(`/messages${!reset && this.cursor ? `?cursor=${encodeURIComponent(this.cursor)}` : ''}`);
            const list = this.view.querySelector('.communityMessages');
            if (reset) { list.innerHTML = ''; this.items.clear(); }
            data.items.forEach(item=> { if (!this.items.has(item.id)) list.append(this.renderMessage(item)); this.items.set(item.id,item); });
            this.cursor = data.nextCursor;
            this.view.querySelector('.communityLoadMore').classList.toggle('hide', !this.cursor);
            this.setError(data.items.length || list.children.length ? '' : 'No messages yet.');
        } catch (error) { this.setError(error.message); }
    }
    async post() {
        if (this.posting) return;
        this.posting=true;
        const input = this.view.querySelector('textarea');
        try {
            await communityFetch('/messages', { method: 'POST', body: JSON.stringify({ body: input.value, replyTo:this.reply?.id || null }) });
            input.value = ''; this.reply=null; this.renderReply(); input.dispatchEvent(new Event('input')); await this.load(true);
        } catch (error) { this.setError(error.message); } finally { this.posting=false; }
    }
    renderReply() {
        this.replyHost.replaceChildren();
        if (this.reply) this.replyHost.append(quotePreview(this.reply,id=>void this.jump(id)),action('×',()=> { this.reply=null; this.renderReply(); }));
    }
    async jump(id) {
        try {
            let row=this.view.querySelector(`[data-message-id="${id}"]`);
            if (!row) {
                const m=await communityFetch(`/messages/${id}`); this.items.set(m.id,m);
                row=this.renderMessage(m); this.view.querySelector('.communityMessages').append(row);
            }
            row.scrollIntoView({block:'center',behavior:'smooth'}); row.classList.add('communityMessageHighlight');
            setTimeout(()=>row.classList.remove('communityMessageHighlight'),2000);
        } catch (error) { this.setError(error.message); }
    }
    async refreshMessages() {
        if (!this.active || this.refreshing || document.visibilityState!=='visible' || !this.me) return;
        this.refreshing=true;
        try {
            const [latest,snapshot]=await Promise.all([communityFetch('/messages'),communityFetch('/messages/snapshot',{method:'POST',body:JSON.stringify({ids:visibleMessageIds(this.view.querySelector('.communityMessages'))})})]);
            if (!this.active || !this.view) return;
            const list=this.view.querySelector('.communityMessages');
            for (const m of snapshot.items) {
                const old=this.items.get(m.id); const row=list.querySelector(`[data-message-id="${m.id}"]`);
                if (m.deleted) { row?.remove(); this.items.delete(m.id); }
                else if (JSON.stringify(old)!==JSON.stringify(m)) { row?.replaceWith(this.renderMessage(m)); this.items.set(m.id,m); }
            }
            for (const m of [...latest.items].reverse()) if (!this.items.has(m.id)) { list.prepend(this.renderMessage(m)); this.items.set(m.id,m); }
            this.setError(list.children.length ? '' : 'No messages yet.');
        } catch (error) { this.setError(error.message); } finally { this.refreshing=false; }
    }
    destroy() { clearInterval(this.refreshTimer); this.active=false; this.emojiPicker.destroy(); this.online.pause(); this.view.querySelector('.communityComposer')?.removeEventListener('submit', this.submit); this.view.querySelector('textarea')?.removeEventListener('input', this.input); this.view = null; }
}

/* eslint-enable @stylistic/max-statements-per-line, no-void, sonarjs/no-nested-template-literals */
