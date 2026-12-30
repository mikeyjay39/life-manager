import { resolveTenantId } from '@/lib/tenant/resolve';

describe('resolveTenantId', () => {
  it('resolves production hostname from the registry', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'lifemancloud.com',
        search: '',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'hostname' });
  });

  it('resolves fake subdomain hostnames for local dev', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'lifemancloud.localhost',
        search: '',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'hostname' });
  });

  it('resolves test-tenant fake subdomain hostnames for local dev', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'test-tenant.localhost',
        search: '',
      })
    ).toEqual({ tenantId: 'test-tenant', source: 'hostname' });
  });

  it('resolves test-tenant production hostname from the registry', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'test-tenant.jeszenka.com',
        search: '',
      })
    ).toEqual({ tenantId: 'test-tenant', source: 'hostname' });
  });

  it('uses ?tenant=test-tenant on localhost', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'localhost',
        search: '?tenant=test-tenant',
      })
    ).toEqual({ tenantId: 'test-tenant', source: 'query-param' });
  });

  it('uses ?tenant= on localhost before env default', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'localhost',
        search: '?tenant=lifemancloud',
        envDefaultTenant: 'lifemancloud',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'query-param' });
  });

  it('returns null for unknown ?tenant= on localhost', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'localhost',
        search: '?tenant=nothing',
      })
    ).toBeNull();
  });

  it('uses EXPO_PUBLIC_DEFAULT_TENANT on localhost when query param is absent', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: '127.0.0.1',
        search: '',
        envDefaultTenant: 'lifemancloud',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'env-default' });
  });

  it('falls back to lifemancloud on localhost', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'localhost',
        search: '',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'hard-default' });
  });

  it('returns null for unknown production hostnames', () => {
    expect(
      resolveTenantId({
        platform: 'web',
        hostname: 'unknown.example.com',
        search: '',
      })
    ).toBeNull();
  });

  it('resolves native builds from EXPO_PUBLIC_TENANT', () => {
    expect(
      resolveTenantId({
        platform: 'ios',
        hostname: '',
        search: '',
        envTenant: 'lifemancloud',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'env-tenant' });
  });

  it('resolves native test-tenant builds from EXPO_PUBLIC_TENANT', () => {
    expect(
      resolveTenantId({
        platform: 'android',
        hostname: '',
        search: '',
        envTenant: 'test-tenant',
      })
    ).toEqual({ tenantId: 'test-tenant', source: 'env-tenant' });
  });

  it('falls back on native when EXPO_PUBLIC_TENANT is unset', () => {
    expect(
      resolveTenantId({
        platform: 'android',
        hostname: '',
        search: '',
      })
    ).toEqual({ tenantId: 'lifemancloud', source: 'hard-default' });
  });
});
