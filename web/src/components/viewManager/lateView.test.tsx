import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Holds back a page's HTML until the test lets it through, like a slow connection.
const { waiting, shown } = vi.hoisted(() => ({
    waiting: new Map<string, () => void>(),
    shown: [] as string[]
}));

vi.mock('lib/globalize', () => ({
    default: {
        translateHtml: ({ default: html }: { default: string }) => new Promise<string>(resolve => {
            waiting.set(html, () => resolve(html));
        })
    }
}));
vi.mock('../focusManager', () => ({ default: { autoFocus: vi.fn() } }));
vi.mock('../layoutManager', () => ({ default: {} }));
vi.mock('../../utils/dashboard', () => ({ default: {} }));
vi.mock('@uupaa/dynamic-import-polyfill', () => ({ importModule: vi.fn() }));
vi.mock('../../apps/legacy/controllers/analytics', () => ({
    default: function () {
        shown.push('analytics');
    }
}));
vi.mock('../../apps/legacy/controllers/analytics.html', () => ({ default: '<div data-role="page" id="analytics"></div>' }));
vi.mock('../../apps/legacy/controllers/mediareports', () => ({
    default: function () {
        shown.push('reports');
    }
}));
vi.mock('../../apps/legacy/controllers/mediareports.html', () => ({ default: '<div data-role="page" id="reports"></div>' }));

let root: Root;
let navigate: NavigateFunction;

const release = (id: string) => {
    waiting.forEach((letThrough, html) => {
        if (html.includes(`id="${id}"`)) letThrough();
    });
};
const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 20)));
const visiblePages = () => [ ...document.querySelectorAll('.mainAnimatedPage:not(.hide)') ].map(page => page.id);

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetModules();
    waiting.clear();
    shown.length = 0;
    document.body.innerHTML = '<div class="mainAnimatedPages"></div><div id="react"></div>';
    const { default: ViewManagerPage } = await import('./ViewManagerPage');
    const { default: viewManager } = await import('./viewManager');
    const Home = () => {
        React.useEffect(() => viewManager.hideView(), []);
        return <p>Home</p>;
    };
    const App = () => {
        navigate = useNavigate();
        return (
            <Routes>
                <Route path='/home' element={<Home />} />
                <Route path='/analytics' element={<ViewManagerPage controller='analytics' view='analytics.html' />} />
                <Route path='/reports' element={<ViewManagerPage controller='mediareports' view='mediareports.html' />} />
            </Routes>
        );
    };
    root = createRoot(document.getElementById('react')!);
    await act(async () => root.render(<MemoryRouter initialEntries={[ '/home' ]}><App /></MemoryRouter>));
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
});

const go = (path: string) => act(async () => navigate(path));

test('shows a page that finishes loading while it is still open', async () => {
    await go('/analytics');
    await settle();
    release('analytics');
    await settle();
    expect(visiblePages()).toEqual([ 'analytics' ]);
});

test('a page that finishes loading after going home stays away', async () => {
    await go('/analytics');
    await settle();
    await go('/home');
    release('analytics');
    await settle();
    expect(visiblePages()).toEqual([]);
    expect(shown).toEqual([]);
});

test('a slower earlier page does not replace the page opened after it', async () => {
    await go('/analytics');
    await settle();
    await go('/reports');
    await settle();
    release('reports');
    await settle();
    release('analytics');
    await settle();
    expect(visiblePages()).toEqual([ 'reports' ]);
});

test('leaving in the moment a page is being put on screen also drops it', async () => {
    await go('/analytics');
    await settle();
    const added = new Promise<void>(resolve => {
        new MutationObserver(() => resolve())
            .observe(document.querySelector('.mainAnimatedPages')!, { childList: true });
    });
    release('analytics');
    await added;
    await go('/home');
    await settle();
    expect(visiblePages()).toEqual([]);

    // The dropped page must load properly when it is opened again.
    await go('/analytics');
    await settle();
    release('analytics');
    await settle();
    expect(visiblePages()).toEqual([ 'analytics' ]);
    expect(shown).toEqual([ 'analytics' ]);

    // Also when it is reached with the Back button.
    await go('/home');
    await act(async () => navigate(-1));
    await settle();
    expect(visiblePages()).toEqual([ 'analytics' ]);
});
