import type { ComponentType } from 'react';

import type { TermsResponse } from '@/lib/api/types';
import type { TenantTheme } from '@/lib/tenant/theme/types';

export type TenantScreens = {
  Home: ComponentType;
  /** Optional. lifemancloud registers Document Manager; test-tenant omits it. */
  Documents?: ComponentType;
  /** Optional. lifemancloud registers Health Manager; test-tenant omits it. */
  Health?: ComponentType;
  /** Optional. lifemancloud registers Car Manager; test-tenant omits it. */
  Car?: ComponentType;
};

export type TenantMeta = {
  id: string;
  mountPath: string;
  apiV1Prefix: string;
  displayName: string;
  hostnames: readonly string[];
  theme?: TenantTheme;
};

/** Frontend mirror of backend TenantMount — one module per tenant product. */
export type TenantModule = TenantMeta & {
  screens: TenantScreens;
  /** Must agree with the backend: true only when `GET /auth/terms` serves Terms. */
  hasTerms: boolean;
  /** Compiled copy for signup and accept until #419. test-tenant omits it. */
  terms?: TermsResponse;
};

export type TenantResolutionSource =
  | 'hostname'
  | 'query-param'
  | 'env-tenant'
  | 'env-default'
  | 'hard-default';

export type TenantResolution = {
  tenantId: string;
  source: TenantResolutionSource;
};
