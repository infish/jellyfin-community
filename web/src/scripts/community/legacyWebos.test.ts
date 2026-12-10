import { afterEach, expect, test, vi } from 'vitest';
vi.mock('scripts/settings/userSettings',()=>({}));
vi.mock('components/focusManager',()=>({default:{autoFocus:vi.fn()}}));
vi.mock('components/homesections/homesections',()=>({default:{loadSections:vi.fn(async()=>{}),resume:vi.fn(async()=>{}),pause:vi.fn(),destroySections:vi.fn()}}));
vi.mock('lib/jellyfin-apiclient',()=>({ServerConnections:{currentApiClient:()=>({getCurrentUser:async()=>({})})}}));
vi.mock('elements/emby-itemscontainer/emby-itemscontainer',()=>({}));
vi.mock('./preview',()=>({CommunityPreview:vi.fn(function(){return {resume:vi.fn(),pause:vi.fn(),destroy:vi.fn()};})}));
vi.mock('./requestBoard',()=>({RequestBoardPreview:vi.fn(function(){return {resume:vi.fn(),pause:vi.fn(),destroy:vi.fn()};})}));
vi.mock('./chat',()=>({initializeChat:vi.fn()}));
vi.mock('./api',()=>({communityFetch:vi.fn(),createId:()=> 'test_session_abcdefgh'}));
import HomeTab from '../../apps/legacy/controllers/hometab';
import homeSections from 'components/homesections/homesections';
import { CommunityPreview } from './preview';
import { RequestBoardPreview } from './requestBoard';
import { initializePresence } from './presence';
import { initializeChat } from './chat';
import { communityFetch } from './api';
const tv='Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/68.0.3440.106 Safari/537.36 WebAppManager';
afterEach(()=>{vi.restoreAllMocks();vi.clearAllMocks();vi.clearAllTimers();vi.useRealTimers();document.body.innerHTML='';});
function oldTv() {
 vi.spyOn(navigator,'userAgent','get').mockReturnValue(tv);
 vi.spyOn(Element.prototype,'replaceChildren').mockImplementation(undefined as unknown as typeof Element.prototype.replaceChildren);
 Object.defineProperty(Element.prototype,'replaceChildren',{value:undefined,configurable:true,writable:true});
}
test('old LG webOS loads and resumes standard home sections without constructing custom features',async()=>{
 oldTv();const view=document.createElement('div');view.innerHTML='<div class="sections"></div>';document.body.append(view);
 const tab=new HomeTab(view,{});await tab.onResume({autoFocus:true});await tab.onResume({});tab.onPause();tab.destroy();
 expect(CommunityPreview).not.toHaveBeenCalled();expect(RequestBoardPreview).not.toHaveBeenCalled();
 expect(homeSections.loadSections).toHaveBeenCalledOnce();expect(homeSections.resume).toHaveBeenCalledOnce();
 expect(view.querySelector('.sections')).not.toBeNull();expect(view.querySelector('.communityPreview')).toBeNull();
});
test('old LG webOS does not initialize global chat or presence polling',()=>{
 vi.useFakeTimers();oldTv();const button=document.createElement('button');button.innerHTML='<span class="communityPresenceCount"></span>';initializePresence(button);
 expect(initializeChat).not.toHaveBeenCalled();expect(communityFetch).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
});
