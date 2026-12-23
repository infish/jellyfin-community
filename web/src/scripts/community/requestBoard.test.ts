/// <reference types="vite/client" />
import { afterEach,expect,test,vi } from 'vitest';
import template from '../../apps/legacy/controllers/requestmedia.html?raw';
vi.mock('./api',()=>({communityFetch:vi.fn(),profileAvatar:()=>document.createElement('span')}));
import { communityFetch } from './api';
import RequestMediaPage from '../../apps/legacy/controllers/requestmedia';
import { requestCard,RequestBoardPreview } from './requestBoard';
let page:RequestMediaPage | undefined;
afterEach(()=> {page?.destroy();page=undefined;vi.restoreAllMocks();document.body.replaceChildren();});

function setup(state='not_found') {
    vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
    document.body.innerHTML=template;
    HTMLElement.prototype.scrollIntoView=vi.fn();
    const title={mediaType:'movie',mediaId:1,title:'Exact Movie',year:2021,seasons:[]};
    vi.mocked(communityFetch).mockImplementation(async path=> {
        if (path==='/me') return {id:'self',name:'Self',isAdmin:false};
        if (path==='/request-board/config') return {isAdmin:false,catalogReady:true};
        if (path==='/request-board') return {items:[]};
        return {title,library:{state,matches:[],seasons:[]}};
    });
    const view=document.querySelector<HTMLElement>('#requestMediaPage')!;
    page=new RequestMediaPage(view); return {view,title};
}

test('an owned movie cannot be submitted from the interface; movie editions are not requested',async()=> {
    const {view,title}=setup('available'); await page!.onResume(); await page!.select(title);
    const button=view.querySelector<HTMLButtonElement>('.requestConfirm')!;
    expect(button.disabled).toBe(true); expect(button.textContent).toBe('Already available');
    button.click();
    expect(vi.mocked(communityFetch).mock.calls.some(([,options])=>(options as RequestInit)?.method==='POST')).toBe(false);
    expect(view.querySelector('.requestSearchSection')!.textContent).not.toMatch(/director.s cut|4K|quality profile/i);
});

test('ambiguous library matches require explicit manual confirmation',async()=> {
    const {view,title}=setup('needs_check'); await page!.onResume(); await page!.select(title);
    expect(view.querySelector<HTMLButtonElement>('.requestConfirm')!.disabled).toBe(true);
    const checkbox=view.querySelector<HTMLInputElement>('.requestManualCheck')!; checkbox.checked=true; checkbox.dispatchEvent(new Event('change'));
    expect(view.querySelector<HTMLButtonElement>('.requestConfirm')!.disabled).toBe(false);
});

test('request deletion controls only appear on permitted entries',()=> {
    const item={title:'Movie',mediaType:'movie',year:2000,requests:[{id:'other',authorId:'other',displayName:'Other',seasons:[],status:'requested',createdAt:1,canRemove:false}]};
    const card=requestCard(item,{id:'self',isAdmin:false},vi.fn(),vi.fn());
    expect(card.textContent).not.toContain('Remove');
    item.requests[0].canRemove=true;
    const adminCard=requestCard(item,{id:'self',isAdmin:true},vi.fn(),vi.fn());
    expect(adminCard.textContent).toContain('Remove request');
    expect(adminCard.querySelector('select')).not.toBeNull();
});

test('a restricted account cannot inherit catalogue details or credentials from a previous view session',async()=> {
    const {view}=setup(); await page!.onResume();
    view.querySelector('.requestBoardCards')!.textContent='Previous account request';
    view.querySelector<HTMLInputElement>('#requestTmdbToken')!.value='unsaved-private-token';
    vi.mocked(communityFetch).mockImplementation(async()=> {throw new Error('Catalogue unavailable for this account');});
    await page!.onResume();
    expect(view.querySelector('.requestBoardCards')!.textContent).toBe('');
    expect(view.querySelector<HTMLInputElement>('#requestTmdbToken')!.value).toBe('');
    expect(view.querySelector<HTMLFormElement>('.requestTmdbSetup')!.hidden).toBe(true);
});

test('home request cards disappear when session access fails',async()=> {
    vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
    const host=document.createElement('section');document.body.append(host);
    const preview=new RequestBoardPreview(host);preview.active=true;
    host.querySelector('.requestBoardPreviewCards')!.textContent='Previous session requests';
    vi.mocked(communityFetch).mockRejectedValue(new Error('Not permitted'));
    await preview.refresh();
    expect(host.querySelector('.requestBoardPreviewCards')!.textContent).toBe('');preview.destroy();
});

test('identifier controls are admin-only and available entries show their cleanup date',async()=>{
 const item={mediaId:1,title:'Movie',mediaType:'movie',year:2000,requests:[{id:'request',authorId:'self',displayName:'Self',seasons:[],status:'available',createdAt:1,canRemove:true,removeAfter:1700000000000}]};
 const ordinary=requestCard(item,{id:'self',isAdmin:false},vi.fn(),vi.fn());expect(ordinary.textContent).not.toContain('Title IDs');expect(ordinary.textContent).toContain('Leaves board');
 vi.mocked(communityFetch).mockResolvedValue({imdb:'tt0117951',imdbUrl:'https://www.imdb.com/title/tt0117951/',tmdb:'1',tmdbUrl:'https://www.themoviedb.org/movie/1'});
 const admin=requestCard(item,{id:'self',isAdmin:true},vi.fn(),vi.fn());admin.querySelector<HTMLButtonElement>('.requestIdentifiers button')!.click();await vi.waitFor(()=>expect(admin.textContent).toContain('IMDb: tt0117951'));
 expect(admin.querySelector('.requestIdentifiers a')?.getAttribute('href')).toBe('https://www.imdb.com/title/tt0117951/');
});

const boardItem=(mediaType:string,...states:[string,boolean][])=>({mediaId:7,title:'Title',mediaType,year:2000,requests:states.map(([status,sent],n)=>({id:`r${n}`,authorId:'other',displayName:'Other',seasons:[],status,sent,createdAt:1,canRemove:true}))});
const adminCard=(item:ReturnType<typeof boardItem>,onChange=vi.fn(),isAdmin=true)=>requestCard(item,{id:'self',isAdmin},onChange,vi.fn());
const addButton=(card:HTMLElement)=>card.querySelector<HTMLButtonElement>('.requestDownload button');

test('only administrators see Add, and it names the right app',async()=> {
    const movie=boardItem('movie',['requested',false]);
    expect(adminCard(movie,vi.fn(),false).querySelector('.requestDownload')).toBeNull();
    expect(requestCard(movie,{id:'self',isAdmin:true},null,null,true).querySelector('.requestDownload')).toBeNull();
    expect(addButton(adminCard(boardItem('tv',['requested',false])))!.textContent).toBe('Add to Sonarr');
    vi.mocked(communityFetch).mockReset().mockResolvedValue({app:'Radarr',existing:false});
    const onChange=vi.fn(),card=adminCard(movie,onChange),button=addButton(card)!; expect(button.textContent).toBe('Add to Radarr');
    button.click(); expect(button.disabled).toBe(true); expect(button.textContent).toBe('Adding…');
    await vi.waitFor(()=>expect(onChange).toHaveBeenCalledOnce());
    expect(vi.mocked(communityFetch).mock.calls).toEqual([['/request-board/title/movie/7/add',{method:'POST'}]]);
    expect(card.querySelector('.requestDownload')!.textContent).toBe('Sent to Radarr');
});

test('a failed add shows the error and offers Retry',async()=> {
    vi.mocked(communityFetch).mockReset().mockRejectedValueOnce(new Error('Radarr could not be reached')).mockResolvedValueOnce({});
    const onChange=vi.fn(),card=adminCard(boardItem('movie',['requested',false]),onChange),button=addButton(card)!; button.click();
    await vi.waitFor(()=>expect(card.querySelector('[role="alert"]')!.textContent).toBe('Radarr could not be reached'));
    expect(button.textContent).toBe('Retry'); expect(button.disabled).toBe(false); expect(onChange).not.toHaveBeenCalled();
    button.click(); expect(card.querySelector('[role="alert"]')!.textContent).toBe(''); await vi.waitFor(()=>expect(onChange).toHaveBeenCalledOnce());
});

test('sent and finished titles show no Add button',()=> {
    const sent=adminCard(boardItem('tv',['in_progress',true],['available',false]));
    expect(addButton(sent)).toBeNull(); expect(sent.querySelector('.requestDownload')!.textContent).toBe('Sent to Sonarr');
    expect(adminCard(boardItem('movie',['available',true],['declined',false])).querySelector('.requestDownload')).toBeNull();
    expect(addButton(adminCard(boardItem('tv',['in_progress',true],['requested',false])))).not.toBeNull();
});

const savedApps=()=>({radarr:{configured:true,url:'http://nas:7878',keySaved:true,qualityProfileId:2,rootFolder:'/films'},sonarr:{configured:false,url:'',keySaved:false,qualityProfileId:null,rootFolder:null}});
async function setupAdmin() {
    const {view}=setup();
    vi.mocked(communityFetch).mockImplementation(async path=> {
        if (path==='/me') return {id:'self',name:'Self',isAdmin:true};
        if (path==='/request-board/config') return {isAdmin:true,catalogReady:true};
        if (path==='/request-board') return {items:[]};
        if (path.endsWith('/test')) return {version:'6.0.0',qualityProfiles:[{id:1,name:'Any'},{id:2,name:'HD'}],rootFolders:['/other','/films']};
        return savedApps();
    });
    await page!.onResume();
    const form=(app:string)=>view.querySelector<HTMLFormElement>(`.requestDownloadSetup[data-app="${app}"]`)!;
    const field=<T extends HTMLElement>(app:string,name:string)=>form(app).querySelector<T>(`.requestDownload${name}`)!;
    return {view,form,field};
}

test('profiles and folders unlock only after a successful test',async()=> {
    const {form,field}=await setupAdmin();
    const profile=field<HTMLSelectElement>('radarr','Profile'),folder=field<HTMLSelectElement>('radarr','Folder'),save=field<HTMLButtonElement>('radarr','Save'),url=field<HTMLInputElement>('radarr','Url');
    expect(form('radarr').hidden).toBe(false); expect(url.value).toBe('http://nas:7878');
    expect(field<HTMLInputElement>('radarr','Key').placeholder).toBe('Saved'); expect(field<HTMLInputElement>('sonarr','Key').placeholder).toBe('');
    const locked=()=>[profile,folder,save].map(control=>control.disabled); expect(locked()).toEqual([true,true,true]);
    vi.mocked(communityFetch).mockRejectedValueOnce(new Error('Radarr did not accept the API key'));
    field('radarr','Test').click(); await vi.waitFor(()=>expect(field('radarr','Status').textContent).toBe('Radarr did not accept the API key'));
    expect(locked()).toEqual([true,true,true]);
    field('radarr','Test').click(); await vi.waitFor(()=>expect(locked()).toEqual([false,false,false]));
    expect([profile.value,folder.value]).toEqual(['2','/films']); expect(field<HTMLButtonElement>('sonarr','Save').disabled).toBe(true);
    form('radarr').dispatchEvent(new Event('submit',{cancelable:true}));
    await vi.waitFor(()=>expect(field('radarr','Status').textContent).toBe('Radarr settings saved.'));
    const put=vi.mocked(communityFetch).mock.calls.find(([,options])=>(options as RequestInit)?.method==='PUT')!;
    expect(put[0]).toBe('/request-board/download-apps/radarr');
    expect(JSON.parse((put[1] as RequestInit).body as string)).toEqual({url:'http://nas:7878',apiKey:'',qualityProfileId:2,rootFolder:'/films'});
    url.value='http://other'; url.dispatchEvent(new Event('input',{bubbles:true})); expect(locked()).toEqual([true,true,true]);
});

test('editing the address while saving keeps Save locked until the next test',async()=> {
    const {form,field}=await setupAdmin(); const save=field<HTMLButtonElement>('radarr','Save'),url=field<HTMLInputElement>('radarr','Url');
    field('radarr','Test').click(); await vi.waitFor(()=>expect(save.disabled).toBe(false));
    let finish!:(value:unknown)=>void; vi.mocked(communityFetch).mockReturnValueOnce(new Promise(resolve=> {finish=resolve;}));
    form('radarr').dispatchEvent(new Event('submit',{cancelable:true}));
    url.value='http://other'; url.dispatchEvent(new Event('input',{bubbles:true})); finish(savedApps()); await new Promise(resolve=>setTimeout(resolve));
    expect(save.disabled).toBe(true); expect(url.value).toBe('http://other');
});

test('download app keys are cleared when the page is left',async()=> {
    const {view,form,field}=await setupAdmin();
    field<HTMLInputElement>('radarr','Key').value='secret'; field<HTMLInputElement>('sonarr','Key').value='secret';
    view.dispatchEvent(new Event('viewhide'));
    for (const app of ['radarr','sonarr']) {expect(field<HTMLInputElement>(app,'Key').value).toBe(''); expect(form(app).hidden).toBe(true);}
    field<HTMLInputElement>('radarr','Key').value='secret'; vi.mocked(communityFetch).mockRejectedValue(new Error('Not permitted')); await page!.onResume();
    expect(field<HTMLInputElement>('radarr','Key').value).toBe(''); expect(form('radarr').hidden).toBe(true);
});
