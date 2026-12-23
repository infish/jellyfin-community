import { communityFetch } from 'scripts/community/api';
import { action } from 'scripts/community/socialWidgets';
import { requestCard, requestPoster } from 'scripts/community/requestBoard';
import 'scripts/community/community.scss';

export default class RequestMediaPage {
    constructor(view) {
        this.view=view; this.selected=null; this.items=[]; this.page=1; this.revision=0;
        this.show=()=>void this.onResume(); this.hide=()=> {this.active=false; clearInterval(this.timer); clearTimeout(this.searchTimer); this.searchController?.abort(); this.revision++; this.view.querySelector('#requestTmdbToken').value=''; this.view.querySelector('#requestLibraryKey').value=''; this.resetDownloadApps();};
        view.addEventListener('viewshow',this.show); view.addEventListener('viewhide',this.hide);
        this.submitSearch=event=> {event.preventDefault(); void this.search(false);};
        this.typedSearch=()=> {
            this.revision++; this.selected=null; view.querySelector('.requestSelection').hidden=true;
            clearTimeout(this.searchTimer); this.searchController?.abort();
            if (view.querySelector('#requestQuery').value.trim().length>=2) this.searchTimer=setTimeout(()=>void this.search(false),300);
            else view.querySelector('.requestResults').replaceChildren();
        };
        view.querySelector('.requestSearchBar').addEventListener('submit',this.submitSearch);
        view.querySelector('#requestQuery').addEventListener('input',this.typedSearch);
        view.querySelector('.requestMediaType').addEventListener('change',this.typedSearch);
        view.querySelector('.requestSearchMore').addEventListener('click',()=>void this.search(true));
        view.querySelector('.requestConfirm').addEventListener('click',()=>void this.submit());
        view.querySelector('.requestBoardFilter').addEventListener('change',()=>this.renderBoard());
        view.querySelector('.requestBoardState').addEventListener('change',()=>this.renderBoard());
        view.querySelector('.requestBoardMine').addEventListener('change',()=>this.renderBoard());
        view.querySelector('.requestAddButton').addEventListener('click',()=> {view.querySelector('#requestQuery').focus(); view.querySelector('.requestSearchSection').scrollIntoView({block:'start',behavior:'smooth'});});
        view.querySelector('.requestTmdbSetup').addEventListener('submit',event=> {event.preventDefault(); void this.connect();});
        view.querySelector('.requestLibrarySetup').addEventListener('submit',event=> {event.preventDefault(); void this.connectLibrary();});
        for (const form of this.downloadForms()) {
            form.addEventListener('submit',event=> {event.preventDefault(); void this.saveDownloadApp(form);});
            form.querySelector('.requestDownloadTest').addEventListener('click',()=>void this.testDownloadApp(form));
            for (const name of ['Url','Key']) form.querySelector(`.requestDownload${name}`).addEventListener('input',()=> {this.lockDownloadApp(form,true); form.querySelector('.requestDownloadTest').disabled=false; form.querySelector('.requestDownloadStatus').textContent='';});
        }
        view.querySelector('.requestManualCheck').addEventListener('change',()=>this.updateConfirm());
    }
    error(message='') {if (this.view) this.view.querySelector('.communityError').textContent=message;}
    async onResume() {
        const revision=++this.revision;
        this.me=null; this.config=null; this.selected=null; this.items=[]; this.boardKey=null; this.loading=false;
        this.view.querySelector('.requestBoardCards').replaceChildren();
        this.view.querySelector('.requestResults').replaceChildren();
        this.view.querySelector('.requestSelection').hidden=true;
        this.view.querySelector('.requestSearchMore').hidden=true;
        this.view.querySelector('.requestTmdbSetup').hidden=true; this.view.querySelector('.requestLibrarySetup').hidden=true;
        this.view.querySelector('#requestTmdbToken').value=''; this.view.querySelector('#requestLibraryKey').value='';
        this.resetDownloadApps();
        this.view.querySelector('#requestQuery').disabled=true;
        this.view.querySelector('.requestSearchSubmit').disabled=true;
        this.view.querySelector('.requestCatalogNotice').textContent='Checking catalogue access…';
        this.active=true; clearInterval(this.timer); this.timer=setInterval(()=>void this.loadBoard(),15000);
        try {
            const [me,config]=await Promise.all([communityFetch('/me'),communityFetch('/request-board/config')]);
            if (!this.active || revision!==this.revision) return; this.me=me; this.config=config; this.setupState(); await Promise.all([this.loadBoard(),this.loadDownloadApps()]);
        } catch(error) {if (revision===this.revision) {this.view.querySelector('.requestCatalogNotice').textContent='Catalogue access unavailable for this session.'; this.error(error.message);}}
    }
    setupState() {
        this.view.querySelector('.requestTmdbSetup').hidden=!this.config.isAdmin;
        this.view.querySelector('.requestLibrarySetup').hidden=!this.config.isAdmin;
        this.view.querySelector('.requestLibrarySyncStatus').textContent=this.config.backgroundReady ? 'Automatic checks connected. Requests are checked every five minutes.' : 'Not connected. Your requests are checked when you open this board.';
        this.view.querySelector('.requestCatalogNotice').textContent=this.config.catalogReady ? '' : this.config.setupError || 'Title search is waiting for the administrator to connect TMDB. Existing requests remain visible.';
        this.view.querySelector('#requestQuery').disabled=!this.config.catalogReady;
        this.view.querySelector('.requestSearchSubmit').disabled=!this.config.catalogReady;
    }
    downloadForms() {return [...this.view.querySelectorAll('.requestDownloadSetup')];}
    lockDownloadApp(form,locked) {for (const name of ['Profile','Folder','Save']) form.querySelector(`.requestDownload${name}`).disabled=locked;}
    resetDownloadApps() {
        this.downloadApps=null; this.downloadSession=(this.downloadSession || 0)+1;
        for (const form of this.downloadForms()) {
            form.hidden=true; this.lockDownloadApp(form,true); form.querySelector('.requestDownloadTest').disabled=false;
            for (const name of ['Url','Key']) form.querySelector(`.requestDownload${name}`).value='';
            for (const name of ['Profile','Folder','Status']) form.querySelector(`.requestDownload${name}`).replaceChildren();
        }
    }
    async loadDownloadApps() {
        if (!this.config.isAdmin) return;
        const session=this.downloadSession;
        try {
            const settings=await communityFetch('/request-board/download-apps'); if (session!==this.downloadSession) return;
            this.downloadApps=settings;
            for (const form of this.downloadForms()) {this.showDownloadApp(form); form.hidden=false;}
        } catch(error) {if (session===this.downloadSession) this.error(error.message);}
    }
    showDownloadApp(form) {
        const saved=this.downloadApps[form.dataset.app],key=form.querySelector('.requestDownloadKey');
        form.querySelector('.requestDownloadUrl').value=saved.url; key.value=''; key.placeholder=saved.keySaved ? 'Saved' : '';
    }
    // Runs one call for a form and ignores the answer when the page was left or the address or key was edited meanwhile.
    async runDownloadApp(form,button,busy,work) {
        const session=this.downloadSession,read=()=>['Url','Key'].map(name=>form.querySelector(`.requestDownload${name}`).value),[url,apiKey]=read();
        const current=()=> {const now=session===this.downloadSession && read(); return now && now[0]===url && now[1]===apiKey;};
        const status=form.querySelector('.requestDownloadStatus'); button.disabled=true; status.textContent=busy;
        try {
            const done=await work({url,apiKey}); if (current()) {button.disabled=false; status.textContent=done();}
        } catch(error) {if (current()) {button.disabled=false; status.textContent=error.message;}}
    }
    testDownloadApp(form) {
        this.lockDownloadApp(form,true);
        return this.runDownloadApp(form,form.querySelector('.requestDownloadTest'),'Connecting…',async input=> {
            const app=form.dataset.app,data=await communityFetch(`/request-board/download-apps/${app}/test`,{method:'POST',body:JSON.stringify(input)});
            return ()=> {
                const saved=this.downloadApps[app],fill=(name,options,chosen)=> {
                    const select=form.querySelector(`.requestDownload${name}`);
                    select.replaceChildren(...[['','Choose…'],...options].map(([value,label])=> {const option=document.createElement('option'); option.value=String(value); option.textContent=label; return option;}));
                    select.value=options.some(([value])=>value===chosen) ? String(chosen) : '';
                };
                fill('Profile',data.qualityProfiles.map(profile=>[profile.id,profile.name]),saved.qualityProfileId);
                fill('Folder',data.rootFolders.map(folder=>[folder,folder]),saved.rootFolder);
                this.lockDownloadApp(form,false);
                return `Connected. Version ${data.version}. Choose a quality profile and root folder, then save.`;
            };
        });
    }
    saveDownloadApp(form) {
        const button=form.querySelector('.requestDownloadSave'); if (button.disabled) return;
        return this.runDownloadApp(form,button,'Saving…',async input=> {
            const app=form.dataset.app,settings=await communityFetch(`/request-board/download-apps/${app}`,{method:'PUT',body:JSON.stringify({...input,qualityProfileId:Number(form.querySelector('.requestDownloadProfile').value),rootFolder:form.querySelector('.requestDownloadFolder').value})});
            return ()=> {this.downloadApps=settings; this.showDownloadApp(form); return `${app==='radarr' ? 'Radarr' : 'Sonarr'} settings saved.`;};
        });
    }
    async connectLibrary() {
        const revision=this.revision,input=this.view.querySelector('#requestLibraryKey'),button=this.view.querySelector('.requestLibrarySave'); button.disabled=true;
        try {
            await communityFetch('/request-board/library-config',{method:'PUT',body:JSON.stringify({apiKey:input.value})});
            if(!this.active || revision!==this.revision) return;
            input.value=''; this.config.backgroundReady=true; this.setupState(); this.error('Automatic library checks connected.');
        } catch(error) {if(revision===this.revision) this.error(error.message);} finally {button.disabled=false;}
    }
    async connect() {
        const revision=this.revision;
        const input=this.view.querySelector('#requestTmdbToken'),button=this.view.querySelector('.requestTmdbSave'); button.disabled=true;
        try {
            await communityFetch('/request-board/config',{method:'PUT',body:JSON.stringify({token:input.value})});
            if (!this.active || revision!==this.revision) return;
            input.value=''; this.config.catalogReady=true; this.setupState(); this.error('TMDB connected. Search for a movie or show.');
        } catch(error) {this.error(error.message);} finally {button.disabled=false;}
    }
    async search(more) {
        clearTimeout(this.searchTimer);
        if (!this.config?.catalogReady) return;
        const q=this.view.querySelector('#requestQuery').value.trim(); if (q.length<2) return;
        this.searchController?.abort(); this.searchController=new AbortController();
        const revision=++this.revision,type=this.view.querySelector('.requestMediaType').value,page=more ? this.page+1 : 1;
        this.selected=null; this.view.querySelector('.requestSelection').hidden=true; this.error('Searching…');
        try {
            const data=await communityFetch(`/catalog/search?type=${type}&q=${encodeURIComponent(q)}&page=${page}`,{signal:this.searchController.signal});
            if (!this.active || revision!==this.revision) return;
            const results=this.view.querySelector('.requestResults'); if (!more) results.replaceChildren();
            for (const item of data.items) {
                const button=action('',()=>void this.select(item),'requestSearchResult');
                const poster=requestPoster(item); if (poster) button.append(poster);
                const text=document.createElement('span'); const title=document.createElement('strong'); title.textContent=`${item.title}${item.year ? ` (${item.year})` : ''}`;
                const original=document.createElement('small'); original.textContent=item.originalTitle!==item.title ? item.originalTitle : '';
                const overview=document.createElement('span'); overview.textContent=item.overview.slice(0,180); text.append(title,original,overview); button.append(text); results.append(button);
            }
            this.page=page; this.view.querySelector('.requestSearchMore').hidden=page>=data.totalPages;
            this.error(data.items.length ? '' : 'No matching titles.');
        } catch(error) {if (error.name!=='AbortError' && revision===this.revision) this.error(error.message);}
    }
    async select(item) {
        const revision=++this.revision; this.selected=null; const section=this.view.querySelector('.requestSelection'); section.hidden=true;
        this.error('Checking your Jellyfin library…');
        try {
            const data=await communityFetch(`/catalog/${item.mediaType}/${item.mediaId}/check`);
            if (!this.active || revision!==this.revision) return;
            this.selected=data; section.hidden=false;
            section.querySelector('h2').textContent=`${data.title.title}${data.title.year ? ` (${data.title.year})` : ''}`;
            const status=section.querySelector('.requestLibraryResult');
            status.textContent={available:'Already available in your library. No request is needed.',partial:'Some episodes are already available. Select the seasons still needed.',not_found:'Not found in your library. You can add a request.',needs_check:'There is a possible library match without a matching catalogue ID. Check it before requesting.'}[data.library.state];
            const matches=section.querySelector('.requestLibraryMatches'); matches.replaceChildren();
            for (const match of data.library.matches) {const link=document.createElement('a'); link.href=`#/details?id=${encodeURIComponent(match.id)}`; link.textContent=`Open ${match.name}${match.year ? ` (${match.year})` : ''} in Jellyfin`; matches.append(link);}
            const seasons=section.querySelector('.requestSeasons'); seasons.replaceChildren();
            for (const season of data.library.seasons) {
                const label=document.createElement('label'),box=document.createElement('input'); box.type='checkbox'; box.value=String(season.number);
                box.disabled=season.state==='available'; box.checked=!box.disabled;
                const suffix=season.state==='available' ? 'Already available' : season.present ? `${season.present} of ${season.total} episodes available` : 'Not available';
                label.append(box,document.createTextNode(` ${season.name} — ${suffix}`)); seasons.append(label); box.addEventListener('change',()=>this.updateConfirm());
            }
            const manual=section.querySelector('.requestManualCheck'); manual.checked=false; manual.closest('label').hidden=data.library.state!=='needs_check';
            this.updateConfirm(); this.error(); section.scrollIntoView({block:'nearest',behavior:'smooth'});
        } catch(error) {if (revision===this.revision) this.error(`Library check failed: ${error.message}. No request was added.`);}
    }
    updateConfirm() {
        if (!this.selected) return;
        const {title,library}=this.selected;
        const button=this.view.querySelector('.requestConfirm');
        button.disabled=library.state==='available' || (library.state==='needs_check' && !this.view.querySelector('.requestManualCheck').checked) || (title.mediaType==='tv' && !this.view.querySelector('.requestSeasons input:checked:not(:disabled)'));
        button.textContent=library.state==='available' ? 'Already available' : title.mediaType==='tv' ? 'Request selected seasons' : 'Add request';
    }
    async submit() {
        if (!this.selected || this.submitting) return;
        this.submitting=true; const button=this.view.querySelector('.requestConfirm'); button.disabled=true;
        try {
            const title=this.selected.title,seasons=[...this.view.querySelectorAll('.requestSeasons input:checked:not(:disabled)')].map(input=>Number(input.value));
            const result=await communityFetch('/request-board',{method:'POST',body:JSON.stringify({mediaType:title.mediaType,mediaId:title.mediaId,seasons,manualChecked:this.view.querySelector('.requestManualCheck').checked})});
            this.selected=null; this.view.querySelector('.requestSelection').hidden=true;
            this.error(result.existing ? 'Your request is already on the board; any additional seasons were included.' : 'Your request was added to the board.'); await this.loadBoard();
        } catch(error) {this.error(error.message); this.updateConfirm();} finally {this.submitting=false;}
    }
    async loadBoard() {
        if (!this.active || this.loading || document.visibilityState!=='visible') return;
        this.loading=true;
        const revision=this.revision;
        try {const data=await communityFetch('/request-board'); if (!this.active || revision!==this.revision) return;
            const key=JSON.stringify(data.items); if (key!==this.boardKey) {this.items=data.items; this.boardKey=key; this.renderBoard();}
        } catch(error) {this.error(error.message);} finally {this.loading=false;}
    }
    renderBoard() {
        const type=this.view.querySelector('.requestBoardFilter').value,mine=this.view.querySelector('.requestBoardMine').checked;
        const state=this.view.querySelector('.requestBoardState').value;
        const host=this.view.querySelector('.requestBoardCards'); host.replaceChildren();
        const items=this.items.filter(item=>type==='all' || item.mediaType===type).map(item=>({...item,requests:item.requests.filter(r=>(!mine || r.authorId===this.me?.id) && (state==='all' || (state==='outstanding' ? ['requested','in_progress'].includes(r.status) : r.status===state)))})).filter(item=>item.requests.length);
        host.append(...items.map(item=>requestCard(item,this.me,()=>this.loadBoard(),text=>this.error(text))));
        this.view.querySelector('.requestBoardEmpty').textContent=items.length ? '' : 'No requests here yet.';
    }
    destroy() {this.hide(); this.view.removeEventListener('viewshow',this.show); this.view.removeEventListener('viewhide',this.hide); this.view.querySelector('.requestSearchBar').removeEventListener('submit',this.submitSearch); this.view.querySelector('#requestQuery').removeEventListener('input',this.typedSearch); this.view=null;}
}
