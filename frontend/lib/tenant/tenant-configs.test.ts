import { lifemancloudTenant } from '@/tenants/lifemancloud/config';
import { testTenant } from '@/tenants/test-tenant/config';

// Only the flag matters here. The real screens do not load in this test runner.
vi.mock('@/tenants/lifemancloud/screens/AlertsScreen', () => ({ default: () => null }));
vi.mock('@/tenants/lifemancloud/screens/CarScreen', () => ({ default: () => null }));
vi.mock('@/tenants/lifemancloud/screens/DocumentManagerScreen', () => ({ default: () => null }));
vi.mock('@/tenants/lifemancloud/screens/HealthScreen', () => ({ default: () => null }));
vi.mock('@/tenants/lifemancloud/screens/HomeScreen', () => ({ default: () => null }));
vi.mock('@/tenants/test-tenant/screens/HomeScreen', () => ({ default: () => null }));

describe('tenant configs', () => {
  it('turns the Terms on for lifemancloud only', () => {
    expect(lifemancloudTenant.hasTerms).toBe(true);
    expect(testTenant.hasTerms).toBe(false);
  });
});
