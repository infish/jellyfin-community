/**
 * Wheel volume shortcuts belong to volume controls or the bare video surface.
 * On the video page, Ctrl+wheel (and touchpad pinch, which browsers send as
 * Ctrl+wheel) is kept from zooming the page: zoom only scaled the player
 * controls while the video stayed full-screen, which looked like a stuck screen.
 */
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
        if (event.defaultPrevented) return;
        if (videoPage && event.ctrlKey) event.preventDefault();
        const element = event.target;
        if (!(element instanceof Element)) return;
        const overVolume = controls.contains(element);
        const overVideo = !!videoPage && (element === videoPage
            || element.matches('.videoPlayerContainer, video.htmlvideoplayer'));
        if (!overVolume && !overVideo) return;
        if (blocked() || (event.ctrlKey && !videoPage) || event.metaKey
            || !Number.isFinite(event.deltaY) || !event.deltaY
            || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        event.preventDefault();
        adjust(event.deltaY < 0 ? 'up' : 'down');
    };
    target.addEventListener('wheel', onWheel, { passive: false });
    return () => target.removeEventListener('wheel', onWheel);
}
