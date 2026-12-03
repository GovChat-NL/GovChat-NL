# Admin access behind a path proxy

The admin UI supports direct access at the origin root and reverse proxies that
strip an external path prefix before forwarding requests. No platform-specific
base URL, forwarded-header trust, or additional public listener is required.

For example, an external `/management/dashboard` request can be forwarded to
the existing `/dashboard` route. Login/logout redirects, navigation, editor
assets, downloads and browser API requests retain `/management/` in the browser.
The external prefix must end in `/` when opening its root.

Admin pages with a trailing slash redirect to their canonical slashless page,
so relative links and API requests resolve against a consistent directory.
Authentication redirects from nested asset/API paths resolve to the same admin
login directory. A proxy that retains its prefix upstream must strip it or use
a separate routing adapter; this change does not mount the server at a new path.

Existing admin authentication, session lifetime, cookie attributes, private
caching, API authorization and public/internal server routes are unchanged.
The proxy must preserve the deployment's existing access controls. Path-aware
navigation is not a substitute for ingress authentication.

Regression coverage is in [the navigation unit tests](../../../tests/manual/admin-navigation.test.js)
and [the HTTP integration tests](../../../tests/manual/admin-navigation-route.test.js).
The [optional Chromium smoke test](../../../tests/manual/admin-navigation-browser.cjs)
starts a disposable local server and path-stripping proxy with fixture-only data
and credentials. Run it from the repository root with Node, with Playwright,
its Chromium browser, and the admin dependencies available to the module loader.
