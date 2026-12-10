/** Wheel volume shortcuts belong to volume controls or the bare video surface. */
export function bindVolumeWheel(
    controls: HTMLElement,
    adjust: (direction: 'up' | 'down') => void,
    blocked: () => boolean,
    videoPage?: HTMLElement
) {
    const target = videoPage ? controls.ownerDocument : controls;
    const onWheel = (rawEvent: Event) => {
        if (!(rawEvent instanceof WheelEvent)) return;
        const event = rawEvent;
        const element = event.target;
        if (!(element instanceof Element)) return;
        const overVolume = controls.contains(element);
        const overVideo = !!videoPage && (element === videoPage
            || element.matches('.videoPlayerContainer, video.htmlvideoplayer'));
        if (!overVolume && !overVideo) return;
        if (blocked() || event.defaultPrevented || event.ctrlKey || event.metaKey
            || !Number.isFinite(event.deltaY) || !event.deltaY
            || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        event.preventDefault();
        adjust(event.deltaY < 0 ? 'up' : 'down');
    };
    target.addEventListener('wheel', onWheel, { passive: false });
    return () => target.removeEventListener('wheel', onWheel);
}
