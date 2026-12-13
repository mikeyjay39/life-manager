import type { ComponentType } from 'react';

import type { TenantTheme } from '@/lib/tenant/theme/types';

export type TenantScreens = {
  Home: ComponentType;
  /** Optional. life-manager registers Document Manager; test-tenant omits it. */
  Documents?: ComponentType;
  /** Optional. life-manager registers Health Manager; test-tenant omits it. */
  Health?: ComponentType;
  /** Optional. life-manager registers Car Manager; test-tenant omits it. */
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

export type TermsSection = { heading: string; body: string };

export type TenantTerms = {
  /** Must equal the backend tenant terms version. */
  version: string;
  title: string;
  /** ISO date YYYY-MM-DD shown as "Last updated". */
  lastUpdated: string;
  /** True until the owner reviews the text. Shows a banner. */
  draft: boolean;
  sections: readonly TermsSection[];
};

/** Frontend mirror of backend TenantMount — one module per tenant product. */
export type TenantModule = TenantMeta & {
  screens: TenantScreens;
  /** Optional. life-manager has Terms; test-tenant omits it. */
  terms?: TenantTerms;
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
