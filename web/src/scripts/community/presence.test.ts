import {afterEach,expect,test,vi} from 'vitest';
vi.mock('./api',()=>({communityFetch:vi.fn(),createId:()=> 'test_session_abcdefgh'}));
vi.mock('./chat',()=>({initializeChat:vi.fn()}));
import {communityFetch} from './api';
import {initializePresence} from './presence';
import {onlineDot,updateOnline} from './socialWidgets';
afterEach(()=> {vi.clearAllTimers();vi.useRealTimers();vi.restoreAllMocks();document.body.replaceChildren();});

test('a delayed header poll cannot relight author dots after an invisible preference change',async()=> {
    vi.useFakeTimers();vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
    let finishOld:(value:unknown)=>void=()=> undefined;let reads=0;
    vi.mocked(communityFetch).mockImplementation(async path=> {
        if (path==='/presence/heartbeat') return {};
        if (++reads===1) return new Promise(resolve=> {finishOld=resolve;});
        return {users:[]};
    });
    const button=document.createElement('button');button.innerHTML='<span class="communityPresenceCount"></span>';
    const dot=onlineDot('self');document.body.append(button,dot);updateOnline([{id:'self'}]);
    initializePresence(button);
    document.dispatchEvent(new CustomEvent('communitypresencechange',{detail:{visible:false}}));
    await vi.waitFor(()=>expect(dot.hidden).toBe(true));
    finishOld({users:[{id:'self',name:'Self'}]});
    await Promise.resolve();await Promise.resolve();await Promise.resolve();
    expect(dot.hidden).toBe(true);
});
