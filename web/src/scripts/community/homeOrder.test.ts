import { afterEach, expect, test, vi } from 'vitest';
vi.mock('scripts/settings/userSettings',()=>({}));
vi.mock('components/focusManager',()=>({default:{autoFocus:vi.fn()}}));
vi.mock('components/homesections/homesections',()=>({default:{
 loadSections:async (host:HTMLElement,_api:unknown,_user:unknown,_settings:unknown,arrangeRows:(rows:HTMLElement)=>void)=>{host.innerHTML='<section data-home-section="smalllibrarytiles">My Media</section><section data-home-section="resume">Continue Watching</section><section data-home-section="nextup">Next Up</section><section data-home-section="latestmedia">Recently Added</section>';arrangeRows(host);},
 resume:async()=>{},pause:()=>{},destroySections:(host:HTMLElement)=>{host.innerHTML='';}
}}));
vi.mock('lib/jellyfin-apiclient',()=>({ServerConnections:{currentApiClient:()=>({getCurrentUser:async()=>({})})}}));
vi.mock('elements/emby-itemscontainer/emby-itemscontainer',()=>({}));
vi.mock('./preview',()=>({CommunityPreview:class {constructor(host:HTMLElement){host.textContent='Community';}resume(){}pause(){}destroy(){}}}));
vi.mock('./requestBoard',()=>({RequestBoardPreview:class {constructor(host:HTMLElement){host.textContent='Requests';}resume(){}pause(){}destroy(){}}}));
import HomeTab from '../../apps/legacy/controllers/hometab';
afterEach(()=>{vi.restoreAllMocks();document.body.innerHTML='';});
test('shared home orders requests, resume, next up, recent additions, community and library tiles on repeated renders',async()=>{
 const view=document.createElement('div');view.innerHTML='<div class="sections"></div>';document.body.append(view);
 const tab=new HomeTab(view,{});
 for(let i=0;i<2;i++){
  await tab.onResume({});
  const rows=Array.from(view.querySelector('.sections')!.children).map(node=>node.textContent);
  expect(rows).toEqual(['Requests','Continue Watching','Next Up','Recently Added','Community','My Media']);
  tab.sectionsRendered=false;
 }
 tab.destroy();
});

test('Collections moves last without changing the order or contents of the other library entries',async()=>{
 const {collectionsLast}=await import('./homeOrder');
 const views=[{Id:'collections',CollectionType:'boxsets'},{Id:'tv',CollectionType:'livetv'},{Id:'movies',CollectionType:'movies'},{Id:'shows',CollectionType:'tvshows'}];
 expect(collectionsLast(views).map(item=>item.Id)).toEqual(['tv','movies','shows','collections']);
 expect(views.map(item=>item.Id)).toEqual(['collections','tv','movies','shows']);
});
