// Move existing rows only: preserve their contents, handlers and relative order.
export function arrangeHomeSections(host, requests, community) {
    const rows = Array.from(host.children).filter(row => row !== requests && row !== community);
    const type = row => row.dataset.homeSection;
    const latest = rows.filter(row => type(row) === 'latestmedia');
    const resume = rows.filter(row => type(row) === 'resume');
    const nextUp = rows.filter(row => type(row) === 'nextup');
    const libraries = rows.filter(row => ['smalllibrarytiles', 'librarybuttons'].includes(type(row)));
    const rest = rows.filter(row => !latest.includes(row) && !resume.includes(row) && !nextUp.includes(row) && !libraries.includes(row));
    host.append(requests, ...resume, ...nextUp, ...latest, community, ...rest, ...libraries);
}

export function collectionsLast(views) {
    return [
        ...views.filter(view => view.CollectionType !== 'boxsets'),
        ...views.filter(view => view.CollectionType === 'boxsets')
    ];
}
