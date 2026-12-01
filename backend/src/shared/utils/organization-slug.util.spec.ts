import { buildOrganizationSlug } from './organization-slug.util.js';

describe('buildOrganizationSlug', () => {
  it('produces different slugs for the same display name', () => {
    const a = buildOrganizationSlug('Shared Acme Org');
    const b = buildOrganizationSlug('Shared Acme Org');
    expect(a).toMatch(/^shared-acme-org-[a-z0-9]+$/);
    expect(b).toMatch(/^shared-acme-org-[a-z0-9]+$/);
    expect(a).not.toBe(b);
  });

  it('falls back when name has no slug chars', () => {
    expect(buildOrganizationSlug('!!!')).toMatch(/^org-[a-z0-9]+$/);
  });
});
