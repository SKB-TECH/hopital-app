import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { routing } from "@/i18n/routing";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/shared/lib/auth/session-cookies";
import { isPublicLocalePath } from "@/shared/lib/auth/public-routes";

const intlMiddleware = createMiddleware(routing);
const DEFAULT_LOCALE = routing.defaultLocale;
const SUPPORTED_LOCALES = new Set<string>(routing.locales);

const PUBLIC_PREFIXES = [
  "/api",
  "/_next",
  "/favicon.ico",
  "/logo.png",
  "/images",
  "/assets",
];

function getLocaleAndPath(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  const first = parts[0];

  if (first && SUPPORTED_LOCALES.has(first)) {
    return {
      locale: first,
      pathWithoutLocale: parts.slice(1).join("/"),
      hasLocale: true,
    };
  }

  return {
    locale: DEFAULT_LOCALE,
    pathWithoutLocale: parts.join("/"),
    hasLocale: false,
  };
}

function isStaticOrApiPath(pathname: string) {
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (isStaticOrApiPath(pathname)) {
    return NextResponse.next();
  }

  const { locale, pathWithoutLocale, hasLocale } = getLocaleAndPath(pathname);
  if (hasLocale && /^(?:desktop\/(?:lists|cashier|consultations)|desktop\/patients(?:\/[a-f0-9-]{36})?)$/i.test(pathWithoutLocale) && process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) {
    const response = intlMiddleware(request);
    response.headers.set("Content-Security-Policy", "object-src 'none'; frame-src 'none'; img-src 'self' blob: data:; connect-src 'self'; form-action 'none'");
    return response;
  }
  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  const isPublicPath = isPublicLocalePath(pathWithoutLocale);

  if (!hasLocale) {
    return intlMiddleware(request);
  }

  if (accessToken && isPublicPath) {
    return NextResponse.redirect(new URL(`/${locale}/overview`, request.url));
  }

  if (!accessToken && !refreshToken && !isPublicPath) {
    const loginUrl = new URL(`/${locale}/login`, request.url);
    if (pathWithoutLocale) {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }

    return NextResponse.redirect(loginUrl);
  }

  return intlMiddleware(request);
}

export const config = {
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
