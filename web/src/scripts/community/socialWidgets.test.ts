import { expect,test,vi } from 'vitest';
vi.mock('./api',()=>({communityFetch:vi.fn()}));
import { onlineDot,updateOnline } from './socialWidgets';

test('message author dots reflect published presence and immediately disappear when invisible',()=> {
    const dot=onlineDot('self'); document.body.append(dot);
    updateOnline([{id:'self',name:'Self'}]); expect(dot.hidden).toBe(false); expect(dot.getAttribute('aria-label')).toBe('Online');
    updateOnline([]); expect(dot.hidden).toBe(true); dot.remove();
});
