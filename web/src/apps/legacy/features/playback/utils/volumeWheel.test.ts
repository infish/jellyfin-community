import { afterEach,expect,test,vi } from 'vitest';
import { bindVolumeWheel } from './volumeWheel';
afterEach(()=>document.body.replaceChildren());
function setup() {
    document.body.innerHTML='<div class="volumeButtons"><input type="range"><button>Mute</button></div><section class="chat"><textarea></textarea><div class="messages"></div></section>';
    const controls=document.querySelector<HTMLElement>('.volumeButtons')!,adjust=vi.fn();
    const unbind=bindVolumeWheel(controls,adjust,()=>false);
    return {controls,adjust,unbind};
}
test('touchpad-sized and mouse-wheel scrolling outside volume controls never adjusts volume or cancels scrolling',()=> {
    const {adjust,unbind}=setup();
    for(const target of [document.body,document.querySelector('textarea')!,document.querySelector('.messages')!]) {
        for(const [deltaY,deltaMode] of [[1.25,0],[120,0],[3,1]]) {
            const event=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY,deltaMode});target.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        }
    }
    expect(adjust).not.toHaveBeenCalled();unbind();
});
test('vertical wheel over volume controls adjusts volume once and prevents simultaneous page scrolling; teardown stops it',()=> {
    const {controls,adjust,unbind}=setup();
    const up=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-1.25});controls.querySelector('input')!.dispatchEvent(up);
    expect(adjust).toHaveBeenLastCalledWith('up');expect(up.defaultPrevented).toBe(true);
    const down=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:120});controls.querySelector('button')!.dispatchEvent(down);
    expect(adjust).toHaveBeenLastCalledWith('down');expect(adjust).toHaveBeenCalledTimes(2);
    unbind();const after=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:120});controls.dispatchEvent(after);
    expect(adjust).toHaveBeenCalledTimes(2);expect(after.defaultPrevented).toBe(false);
});
test('horizontal gestures, pinch zoom, canceled events and dialogs are preserved',()=> {
    const {controls,adjust,unbind}=setup();
    for(const options of [{deltaY:0,deltaX:100},{deltaY:1,deltaX:100},{deltaY:1,ctrlKey:true},{deltaY:1,metaKey:true}]) {
        const event=new WheelEvent('wheel',{bubbles:true,cancelable:true,...options});controls.dispatchEvent(event);expect(event.defaultPrevented).toBe(false);
    }
    const canceled=new WheelEvent('wheel',{cancelable:true,deltaY:1});canceled.preventDefault();controls.dispatchEvent(canceled);expect(adjust).not.toHaveBeenCalled();unbind();
    const blocked=bindVolumeWheel(controls,adjust,()=>true),event=new WheelEvent('wheel',{cancelable:true,deltaY:1});controls.dispatchEvent(event);
    expect(adjust).not.toHaveBeenCalled();expect(event.defaultPrevented).toBe(false);blocked();
});

test('bare web and native video surfaces adjust volume, but chat and other player controls still scroll normally',()=> {
    const {controls,adjust,unbind}=setup();unbind();
    const page=document.createElement('div');page.id='videoOsdPage';
    page.append(document.querySelector('.chat')!);
    const position=document.createElement('input');position.type='range';page.append(position);
    document.body.append(page);
    const container=document.createElement('div');container.className='videoPlayerContainer';
    const video=document.createElement('video');video.className='htmlvideoplayer';container.append(video);document.body.append(container);
    const cleanup=bindVolumeWheel(controls,adjust,()=>false,page);
    for (const target of [page,container,video,controls.querySelector('input')!]) {
        const event=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-120});target.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    }
    expect(adjust).toHaveBeenCalledTimes(4);
    for (const target of [document.body,page.querySelector('textarea')!,page.querySelector('.messages')!,position]) {
        for (const deltaY of [1.25,120]) {
            const event=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY});target.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        }
    }
    expect(adjust).toHaveBeenCalledTimes(4);
    cleanup();page.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-120}));expect(adjust).toHaveBeenCalledTimes(4);
});

test('on the video page Ctrl+wheel never zooms the page, and over the video it still changes volume',()=> {
    const {controls,adjust,unbind}=setup();unbind();
    const page=document.createElement('div');page.id='videoOsdPage';
    page.append(document.querySelector('.chat')!);
    document.body.append(page);
    const video=document.createElement('video');video.className='htmlvideoplayer';document.body.append(video);
    const cleanup=bindVolumeWheel(controls,adjust,()=>false,page);
    for (const target of [document.body,page.querySelector('textarea')!,page.querySelector('.messages')!]) {
        const event=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:120,ctrlKey:true});target.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    }
    expect(adjust).not.toHaveBeenCalled();
    const overVideo=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-120,ctrlKey:true});video.dispatchEvent(overVideo);
    expect(overVideo.defaultPrevented).toBe(true);expect(adjust).toHaveBeenCalledWith('up');expect(adjust).toHaveBeenCalledTimes(1);
    const dialogOpen=bindVolumeWheel(controls,adjust,()=>true,page);cleanup();
    const inDialog=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:120,ctrlKey:true});video.dispatchEvent(inDialog);
    expect(inDialog.defaultPrevented).toBe(true);expect(adjust).toHaveBeenCalledTimes(1);
    dialogOpen();
    const afterLeaving=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:120,ctrlKey:true});document.body.dispatchEvent(afterLeaving);
    expect(afterLeaving.defaultPrevented).toBe(false);
});
