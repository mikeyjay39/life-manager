import type { TenantModule } from '@/lib/tenant/types';
import CarScreen from '@/tenants/life-manager/screens/CarScreen';
import DocumentManagerScreen from '@/tenants/life-manager/screens/DocumentManagerScreen';
import HealthScreen from '@/tenants/life-manager/screens/HealthScreen';
import HomeScreen from '@/tenants/life-manager/screens/HomeScreen';
import { lifeManagerTenantMeta } from '@/tenants/life-manager/meta';
import { lifeManagerTerms } from '@/tenants/life-manager/terms';
import { lifeManagerThemeAssets } from '@/tenants/life-manager/theme-assets';

export const lifeManagerTenant: TenantModule = {
  ...lifeManagerTenantMeta,
  theme: {
    ...lifeManagerTenantMeta.theme,
    assets: lifeManagerThemeAssets,
  },
  screens: {
    Home: HomeScreen,
    Documents: DocumentManagerScreen,
    Health: HealthScreen,
    Car: CarScreen,
  },
  terms: lifeManagerTerms,
};
