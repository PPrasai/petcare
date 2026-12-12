import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { CrashBoundary } from '../features/shell/CrashScreen';
import { ServicesProvider } from '../features/shared/services-context';
import { useUiPreferences } from '../state/ui-preferences';
import type { Runtime } from './runtime';
import { router } from './router';
import { useThemeRuntime } from './theme-runtime';

/** Providers: services, Query, router, and the theme attribute on <html>. */
export function App({ runtime }: { runtime: Runtime }) {
  const theme = useUiPreferences((s) => s.theme);
  useThemeRuntime(theme);

  return (
    <CrashBoundary>
      <ServicesProvider value={runtime.services}>
        <QueryClientProvider client={runtime.queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ServicesProvider>
    </CrashBoundary>
  );
}
