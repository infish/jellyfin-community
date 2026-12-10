import { afterEach,expect,test,vi } from 'vitest';
vi.mock('./api',()=>({communityFetch:vi.fn(),messageAvatar:()=>document.createElement('span')}));
vi.mock('./online',()=>({OnlinePanel:class {resume() {} pause() {}}}));
import { communityFetch } from './api';
import { CommunityPreview } from './preview';
let preview:CommunityPreview;
afterEach(()=>{preview?.destroy();vi.restoreAllMocks();document.body.replaceChildren();});
test('homepage reaction controls sit outside links and update while browsing older messages',async()=>{
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');let reactions=[{emoji:'😀',count:1,mine:false,people:[{name:'Peer'}]}];
 const message={id:'first',authorId:'peer',displayName:'Peer',body:'Hello',createdAt:1700000000000,reactions};
 vi.mocked(communityFetch).mockImplementation(async path=>{
  if(path==='/messages')return {items:[message],nextCursor:null};if(path==='/messages/snapshot')return {items:[{...message,reactions}]};
  if(path==='/reactions/board/first')return {reactions:[{...reactions[0],count:2,mine:true}]};throw new Error('Unexpected endpoint');
 });
 const container=document.createElement('div');document.body.append(container);preview=new CommunityPreview(container);preview.active=true;await preview.refresh();
 const card=container.querySelector('.communityPreviewCard')!;expect(card.tagName).toBe('ARTICLE');expect(card.querySelector('a button')).toBeNull();expect(card.querySelector('.communityReactionCount')?.textContent,card.outerHTML).toBe('1');
 card.querySelector<HTMLButtonElement>('.communityReaction')!.click();await vi.waitFor(()=>expect(card.querySelector('[aria-pressed="true"]')).not.toBeNull());
 preview.browsing=true;reactions=[{emoji:'😎',count:3,mine:false,people:[{name:'Other'}]}];await preview.refreshReactions();expect(card.querySelector('.communityReactionCount')?.textContent).toBe('3');
});
