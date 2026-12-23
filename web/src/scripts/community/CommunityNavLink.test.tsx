import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, test } from 'vitest';

import CommunityNavLink from './CommunityNavLink';

const render = (props: { compact: boolean, description?: string }, path = '/home') => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
        <MemoryRouter initialEntries={[ path ]}>
            <CommunityNavLink to='/reports' label='Reports' icon={<i />} {...props} />
        </MemoryRouter>
    );
    return host.querySelector('a')!;
};

test('a top bar link shows its name when there is room', () => {
    const link = render({ compact: false });
    expect(link.textContent).toBe('Reports');
    expect(link.getAttribute('aria-current')).toBeNull();
    expect(render({ compact: false }, '/reports').getAttribute('aria-current')).toBe('page');
});

test('a compact top bar link shows only the icon but keeps its name for screen readers', () => {
    const link = render({ compact: true });
    expect(link.textContent).toBe('');
    expect(link.getAttribute('aria-label')).toBe('Reports');
    expect(render({ compact: true, description: 'Reports, 2 open' }).getAttribute('aria-label')).toBe('Reports, 2 open');
});
