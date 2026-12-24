// Request gate for the whole app — formerly `src/middleware.ts`.
//
// Renamed for Next.js 16, which deprecated the `middleware` convention in favour of `proxy`.
// The functionality is unchanged, but the runtime is not: proxy runs on **Node.js**, and unlike
// middleware that is not configurable. That removes the constraint this file used to work
// around — Prisma could now run here — but the MCP token check stays in the route regardless,
// because a per-request database lookup on the gate that fronts every request is a cost with no
// matching benefit. See docs/ARCHITECTURE.md §6.

import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";
import { passwordSessionRevoked } from "./lib/auth/sessionRevocation";

/**
 * The header the matched path travels on.
 *
 * Spelled out again in `src/lib/team/workspace.ts`, which reads it, rather than imported from
 * here: this file imports next-auth/middleware, and a route bundle has no business pulling that
 * in to learn a string. The two are asserted equal in workspaceCallContext.test.ts.
 */
export const ROUTE_HEADER = "x-opengsc-route";

/**
 * The request headers a route handler sees, carrying the path this request matched.
 *
 * A handler cannot see its own matched path — `headers()` returns HTTP headers, and the route is
 * not one of them — but the proxy can, and it runs in front of every route. So it writes the
 * path down, which is the only honest value for the provider log's `feature`: anything else
 * would be a name someone chose for a route rather than the route.
 *
 * Any inbound value is deleted before ours is written. `set` would replace it anyway; the
 * `delete` is here so that remains true of this function rather than of Headers' semantics. The
 * field is only a label, but a label an outsider can forge is worse than none — it puts a name
 * of their choosing on the rows an operator reads to see what a user was doing.
 */
export function withRouteHeader(req: { headers: Headers; nextUrl: { pathname: string } }): Headers {
  const headers = new Headers(req.headers);
  headers.delete(ROUTE_HEADER);
  headers.set(ROUTE_HEADER, req.nextUrl.pathname);
  return headers;
}

export default withAuth(
  function proxy(req) {
    return NextResponse.next({ request: { headers: withRouteHeader(req) } });
  },
  {
    callbacks: {
      // Allow, in addition to authenticated owners:
      //   • the public guest dashboard pages  (/share/[siteId]/[token])
      //   • API calls that carry a shareToken  (each such route re-validates the token
      //     against site.shareToken + shareEnabled, so this is not a bypass — endpoints
      //     without shareToken support still enforce their own getServerSession check)
      //   • the MCP endpoint, which authenticates with a Bearer token instead of a
      //     session cookie. Without this, withAuth answers an agent's POST with a 307
      //     to /api/auth/signin and the client gets the HTML login page instead of
      //     JSON-RPC — the route's own Bearer check never gets to run. The check is
      //     not skipped, only moved: /api/mcp validates User.mcpToken itself and
      //     answers a JSON-RPC 401 when it is missing or wrong.
      authorized: async ({ token, req }) => {
        const { pathname, searchParams } = req.nextUrl;
        if (pathname === "/api/indexer/webhook") return true;
        if (pathname === "/api/mcp" || pathname.startsWith("/api/mcp/")) return true;
        //   • /.well-known/* — MCP clients probe /.well-known/oauth-protected-resource and
        //     /.well-known/oauth-authorization-server before connecting, to discover whether
        //     the server wants OAuth. Nothing serves those paths here, so the correct answer
        //     is 404 = "no OAuth, use the token you were given". Behind withAuth they instead
        //     answered 307 to the HTML login page, which a client can read as an OAuth server
        //     that exists, sending it into an authorization flow this server cannot complete.
        //     The connector then fails with nothing useful in the error.
        if (pathname.startsWith("/.well-known/")) return true;
        // Accepting an invitation happens before the account exists, so it cannot require a session.
        if (pathname === "/join" || pathname === "/api/team/accept") return true;
        // A client opening a one-time Google connect link has no account and never gets one. The page
        // is an empty shell; both API routes check the link's token themselves (lib/googleConnect).
        if (pathname === "/connect" || pathname === "/api/connect-google" || pathname === "/api/connect-google/start") return true;
        if (pathname.startsWith("/share/")) return true;
        if (pathname.startsWith("/api/") && searchParams.has("shareToken")) return true;
        // ─── wave-nov public prefixes (CONTRACT.md §4) ────────────────────────────────
        // Each route below checks access ITSELF; letting it past the session gate only moves
        // the check, it never removes it. Same bargain as /share/ and /api/mcp above.
        // N9: the embeddable audit widget page — enforces widgetKey + rate limit + Turnstile
        // in the page and /api/public/**.
        if (pathname.startsWith("/embed/")) return true;
        // N9: the widget's public audit + lead intake — rate limited by IP and widgetKey,
        // Turnstile-verified when keys are configured; reads nothing but WidgetSettings.
        if (pathname.startsWith("/api/public/")) return true;
        // N11: the browser extension's API — Bearer User.extToken, checked in the route
        // (constant-time compare, CORS restricted to allowed extension ids, 60 req/min).
        if (pathname.startsWith("/api/ext/")) return true;
        // N8: a client report's public snapshot link — the token is compared in constant time
        // against ClientReport.shareToken; it opens exactly one report and nothing else.
        if (pathname.startsWith("/api/reports/share/")) return true;
        // N8: the client-facing report page (/share/report/<token>) — same token check as
        // above; covered by "/share/" too but named so the intent survives refactors.
        if (pathname.startsWith("/share/report/")) return true;
        // N10: PWA assets must load before any session exists — the service worker fetches
        // them itself; no data inside.
        if (pathname === "/manifest.webmanifest" || pathname === "/sw.js" || pathname.startsWith("/icons/")) return true;
        // A JWT with no subject is the empty token `jwt` writes after a password change.
        if (!token?.sub) return false;
        // Membership is still checked per request. This only drops sessions whose password
        // changed after the token was stamped — the proxy never runs the JWT callback, so
        // without this a page load would still be served to a revoked cookie.
        if (await passwordSessionRevoked(token)) return false;
        return true;
      },
    },
  }
);

// Protect all routes except /login, /api/auth/* and the anonymously fetchable assets.
// robots.txt is one of those assets on purpose: a redirect to the login page instead of
// the file reads to a crawler as a broken/garbage robots.txt, and the noindex pair
// (layout.tsx + next.config.ts) needs crawlers fetching pages, not being bounced.
//
// Every exclusion is anchored. The image exclusion used to be `.*\.png$`, which skipped this
// gate for ANY path ending in .png — `/site/<anything>.png` included, because a dynamic segment
// accepts the suffix. Nothing leaked only because those pages happen to be client shells and the
// API checks its own session; the first server-rendered dynamic page would have served its data
// without a login. Now only a file in the site root (`/logo.svg`, `/favicon.ico`) is exempt; the
// nested public assets either need no exemption (`/partners/*` is only shown after login) or are
// let through by name in `authorized` above (`/icons/`, the manifest, the service worker).
export const config = {
  matcher: [
    "/((?!login(?:/|$)|api/auth/|robots\\.txt$|_next/static/|_next/image|[^/]+\\.svg$|[^/]+\\.png$|[^/]+\\.ico$).*)",
  ],
};
