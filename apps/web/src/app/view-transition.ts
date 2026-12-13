// The route crossfade (SPEC-petcare-003 §5.12.4, ADR-32): the router's `defaultViewTransition`.
// Built once at start. A path change gets the `route` View Transition type; a search-only change
// (a profile tab, `?pet=`), reduced motion, and a Back the browser has already animated get none.

type Option = {
  types: (info: { pathChanged: boolean }) => string[] | false;
};

export function routeViewTransition(): false | Option {
  // The router starts a transition for every navigation, ignoring `types`, on a browser with
  // startViewTransition but no types support, so both must be present.
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    return false;
  }
  if (!globalThis.CSS?.supports?.('selector(:active-view-transition-type(a))')) return false;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let uaTransition = false;
  window.addEventListener(
    'popstate',
    (event) => {
      uaTransition =
        (event as Event & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
    },
    true,
  );

  return {
    types: ({ pathChanged }) => {
      const byBrowser = uaTransition;
      uaTransition = false;
      return pathChanged && !reduce.matches && !byBrowser ? ['route'] : false;
    },
  };
}
