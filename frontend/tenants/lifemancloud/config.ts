import type { TenantModule } from '@/lib/tenant/types';
import AlertsScreen from '@/tenants/lifemancloud/screens/AlertsScreen';
import CarScreen from '@/tenants/lifemancloud/screens/CarScreen';
import DocumentManagerScreen from '@/tenants/lifemancloud/screens/DocumentManagerScreen';
import HealthScreen from '@/tenants/lifemancloud/screens/HealthScreen';
import HomeScreen from '@/tenants/lifemancloud/screens/HomeScreen';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { lifemancloudThemeAssets } from '@/tenants/lifemancloud/theme-assets';

export const lifemancloudTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  theme: {
    ...lifemancloudTenantMeta.theme,
    assets: lifemancloudThemeAssets,
  },
  screens: {
    Home: HomeScreen,
    Documents: DocumentManagerScreen,
    Health: HealthScreen,
    Car: CarScreen,
    Alerts: AlertsScreen,
  },
  hasTerms: true,
};
