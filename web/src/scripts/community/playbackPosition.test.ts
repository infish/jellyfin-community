import { afterEach,expect,test,vi } from 'vitest';
vi.mock('components/playback/playbackmanager',()=>({playbackManager:{}}));
import Events from 'utils/events';
import { EventType } from 'constants/eventType';
import { PlaybackChatPosition } from './playbackPosition';
let position:PlaybackChatPosition;
afterEach(()=>{position?.destroy();document.body.replaceChildren();vi.restoreAllMocks();Reflect.deleteProperty(document,'fullscreenElement');});
test('local video positions Messages above controls and restores on stop; audio and remote playback do not',()=>{
 const root=document.createElement('section');document.body.append(root);const manager={isPlayingVideo:(p:{video:boolean})=>p.video};position=new PlaybackChatPosition(root,manager);
 Events.trigger(manager,'playbackstart',[{isLocalPlayer:true,video:true}]);expect(root.classList.contains('communityChatPlayback')).toBe(true);
 Events.trigger(manager,'playbackstop');expect(root.classList.contains('communityChatPlayback')).toBe(false);
 Events.trigger(manager,'playbackstart',[{isLocalPlayer:false,video:true}]);expect(root.classList.contains('communityChatPlayback')).toBe(false);
 Events.trigger(manager,'playbackstart',[{isLocalPlayer:true,video:false}]);expect(root.classList.contains('communityChatPlayback')).toBe(false);
});
test('chat enters fullscreen containers and returns afterwards without moving into native video elements',()=>{
 const root=document.createElement('section'),fullscreen=document.createElement('div');document.body.append(root,fullscreen);let current:Element|null=fullscreen;Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>current});
 const manager={isPlayingVideo:()=>true};position=new PlaybackChatPosition(root,manager);Events.trigger(manager,'playbackstart',[{isLocalPlayer:true}]);expect(root.parentElement).toBe(fullscreen);
 current=null;document.dispatchEvent(new Event('fullscreenchange'));expect(root.parentElement).toBe(document.body);
 const video=document.createElement('video');document.body.append(video);current=video;document.dispatchEvent(new Event('fullscreenchange'));expect(root.parentElement).toBe(document.body);
});


test('Messages follows the player controls inactivity state and stays visible outside video playback',()=>{
 const root=document.createElement('section');document.body.append(root);const manager={isPlayingVideo:()=>true};position=new PlaybackChatPosition(root,manager);
 Events.trigger(manager,'playbackstart',[{isLocalPlayer:true}]);
 Events.trigger(document,EventType.SHOW_VIDEO_OSD,[false]);expect(root.classList.contains('communityChatControlsHidden')).toBe(true);
 Events.trigger(document,EventType.SHOW_VIDEO_OSD,[true]);expect(root.classList.contains('communityChatControlsHidden')).toBe(false);
 Events.trigger(document,EventType.SHOW_VIDEO_OSD,[false]);Events.trigger(manager,'playbackstop');expect(root.classList.contains('communityChatControlsHidden')).toBe(false);
 Events.trigger(document,EventType.SHOW_VIDEO_OSD,[false]);expect(root.classList.contains('communityChatControlsHidden')).toBe(false);
 position.destroy();Events.trigger(document,EventType.SHOW_VIDEO_OSD,[true]);expect(root.className).toBe('');
});
