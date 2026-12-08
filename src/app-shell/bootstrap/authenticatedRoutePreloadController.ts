import { useEffect, useSyncExternalStore } from 'react';
import { resolveModuleFromPathname } from '@/hooks/controllers/appStateNavigationController';
import type { ModuleType } from '@/constants/navigationConfig';
import { preloadCensusComponentsChunk } from '@/features/census';
import { lazyWithRetry } from '@/utils/lazyWithRetry';

type LoadRouteComponents = () => Promise<unknown>;
type AuthenticatedAppShellComponent =
  typeof import('@/app-shell/runtime/AuthenticatedAppShell').AuthenticatedAppShell;

export interface AuthenticatedRoutePreloadOptions {
  pathname: string | undefined;
  loadCensusComponents?: LoadRouteComponents;
  loadCensusRegisterContent?: LoadRouteComponents;
}

export interface AuthenticatedShellPreloadOptions {
  loadAuthenticatedShell?: LoadRouteComponents;
}

// Cache the resolved shell component so App.tsx can mount it directly without
// entering a <Suspense> fallback (React 19 holds revealed Suspense content back ~300 ms).
let loadedAuthenticatedShell: AuthenticatedAppShellComponent | null | undefined;
let authenticatedShellLoadPromise: Promise<{
  default: AuthenticatedAppShellComponent;
}> | null = null;
const shellListeners = new Set<() => void>();
const notifyShellListeners = () => shellListeners.forEach(listener => listener());
const subscribeShell = (listener: () => void) => {
  shellListeners.add(listener);
  return () => {
    shellListeners.delete(listener);
  };
};

const loadAuthenticatedShellModule = (): Promise<{ default: AuthenticatedAppShellComponent }> => {
  authenticatedShellLoadPromise ??= import('@/app-shell/runtime/AuthenticatedAppShell')
    .then(module => {
      loadedAuthenticatedShell = module.AuthenticatedAppShell;
      notifyShellListeners();
      return { default: module.AuthenticatedAppShell };
    })
    .catch(error => {
      authenticatedShellLoadPromise = null;
      throw error;
    });

  return authenticatedShellLoadPromise;
};

export const LazyAuthenticatedAppShell = lazyWithRetry(loadAuthenticatedShellModule);

export const useLoadedAuthenticatedAppShell = (
  enabled = true
): AuthenticatedAppShellComponent | null | undefined => {
  const loaded = useSyncExternalStore(
    subscribeShell,
    () => loadedAuthenticatedShell,
    () => undefined
  );

  useEffect(() => {
    if (!enabled || loaded !== undefined) {
      return;
    }

    void loadAuthenticatedShellModule().catch(() => {
      if (loadedAuthenticatedShell === undefined) {
        loadedAuthenticatedShell = null;
        notifyShellListeners();
      }
    });
  }, [enabled, loaded]);

  return loaded;
};

const defaultLoadAuthenticatedShell: LoadRouteComponents = () => loadAuthenticatedShellModule();

const defaultLoadCensusComponents: LoadRouteComponents = () => preloadCensusComponentsChunk();

const normalizePathname = (pathname: string | undefined): string =>
  (pathname ?? '/').replace(/^\/+|\/+$/g, '');

const resolvePreloadModuleFromPathname = (pathname: string | undefined): ModuleType | null => {
  const normalizedPath = normalizePathname(pathname);
  if (normalizedPath === 'censo') {
    return 'CENSUS';
  }
  return resolveModuleFromPathname(pathname);
};

export const shouldPreloadAuthenticatedShellForPathname = (
  pathname: string | undefined
): boolean => {
  const normalizedPath = normalizePathname(pathname);
  if (!normalizedPath || normalizedPath === 'login') {
    return false;
  }
  return resolvePreloadModuleFromPathname(pathname) !== null;
};

export const preloadAuthenticatedShellChunk = async ({
  loadAuthenticatedShell = defaultLoadAuthenticatedShell,
}: AuthenticatedShellPreloadOptions = {}): Promise<void> => {
  await loadAuthenticatedShell();
};

export const preloadAuthenticatedRouteChunk = async ({
  pathname,
  loadCensusComponents = defaultLoadCensusComponents,
}: AuthenticatedRoutePreloadOptions): Promise<void> => {
  if (resolvePreloadModuleFromPathname(pathname) !== 'CENSUS') {
    return;
  }

  await loadCensusComponents();
};

export const preloadDefaultPostLoginRoute = async ({
  loadAuthenticatedShell = defaultLoadAuthenticatedShell,
  loadCensusComponents = defaultLoadCensusComponents,
}: {
  loadAuthenticatedShell?: LoadRouteComponents;
  loadCensusComponents?: LoadRouteComponents;
  loadCensusRegisterContent?: LoadRouteComponents;
} = {}): Promise<void> => {
  await Promise.all([loadAuthenticatedShell(), loadCensusComponents()]);
};
