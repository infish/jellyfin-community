// Restrict the fallback to LG webOS engines missing the DOM API our UI needs.
export function householdFeaturesEnabled() {
    return !/Web[0O]S/i.test(navigator.userAgent)
        || typeof Element.prototype.replaceChildren === 'function';
}
