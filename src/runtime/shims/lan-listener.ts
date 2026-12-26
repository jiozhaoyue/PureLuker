import express from 'express';

export interface LanListenerStatus {
  mode: 'main' | 'managed' | 'disabled';
  active: boolean;
  endpoints: Array<{ url: string; address: string; port: number; iface: string }>;
  errors: Array<{ address: string; port: number; code: string; message: string }>;
}

function createEmptyStatus(mode: LanListenerStatus['mode'] = 'disabled'): LanListenerStatus {
  return {
    mode,
    active: false,
    endpoints: [],
    errors: [],
  };
}

const NOT_CONFIGURED_HOLD = Object.freeze({
  ok: false,
  status: 404,
  code: 'HOLD_NOT_FOUND',
  error: 'Managed LAN listener is not configured in browser runtime',
});

export function isIpInCidr(_ip: string, _cidr: string): boolean {
  return false;
}

export async function resolveLocalRouteAddress(): Promise<null> {
  return null;
}

export function createOfferFailureRateLimiter() {
  return (_req: any, _res: any, next: () => void) => next();
}

export function createManagedProtocolApp({
  syncProtocolRouter = null,
  migrationTransferRouter = null,
}: {
  syncProtocolRouter?: any;
  migrationTransferRouter?: any;
} = {}) {
  const app = express();
  app.disable?.('x-powered-by');
  if (syncProtocolRouter) app.use('/api/sync/v1', syncProtocolRouter);
  if (migrationTransferRouter) app.use('/api/users', migrationTransferRouter);
  app.use((_req: any, res: any) => res.status(404).end());
  return app;
}

export function resolveListenerMode(_cliArgs?: unknown): LanListenerStatus['mode'] {
  return 'disabled';
}

export function createManagedLanListener(_deps: Record<string, unknown> = {}) {
  return {
    reconcile: async () => createEmptyStatus('disabled'),
    ensureListening: async () => createEmptyStatus('disabled'),
    getStatus: () => createEmptyStatus('disabled'),
    getStatusForOwner: async (_owner?: unknown) => createEmptyStatus('disabled'),
    getBoundUrls: () => [] as string[],
    registerPairingHold: async (_args?: unknown) => createEmptyStatus('disabled'),
    selectPairingHoldAddress: async (_args?: unknown) => ({ ...NOT_CONFIGURED_HOLD }),
    releasePairingHold: async (_peerId?: string) => createEmptyStatus('disabled'),
    acquireAcceptHold: async (_args?: unknown) => ({
      address: null,
      error: null,
      release: async () => {},
    }),
    registerMigrationHold: async (_args?: unknown) => createEmptyStatus('disabled'),
    selectMigrationHoldAddress: async (_args?: unknown) => ({ ...NOT_CONFIGURED_HOLD }),
    markMigrationInFlight: (_token?: string) => {},
    releaseMigrationHold: async (_token?: string) => createEmptyStatus('disabled'),
    dispose: async () => {},
    start: async () => {},
    stop: async () => {},
  };
}

export const managedLanListener = createManagedLanListener();

export function configureManagedLanListener(deps: Record<string, unknown> = {}) {
  return createManagedLanListener(deps);
}

export default {
  isIpInCidr,
  resolveLocalRouteAddress,
  createOfferFailureRateLimiter,
  createManagedProtocolApp,
  resolveListenerMode,
  createManagedLanListener,
  managedLanListener,
  configureManagedLanListener,
};
