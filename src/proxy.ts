import { NextRequest, NextResponse } from "next/server";

import { isAdminOnlyMode, isOpenToGuests, isScheduledSyncPath, LOGIN_PATH, maintenanceResponse } from "@/lib/admin-only";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

function isAdminPath(pathname: string) {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

async function hasAdminSession(request: NextRequest) {
  // Signature and expiry only: whether the account still counts is checked by the pages and actions themselves.
  return (await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value)) !== null;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Admin-only mode is decided here, before anything reads the database (src/lib/admin-only.ts).
  if (isAdminOnlyMode()) {
    if (isScheduledSyncPath(pathname)) return maintenanceResponse();
    if (isOpenToGuests(pathname)) return NextResponse.next();
    if (await hasAdminSession(request)) return NextResponse.next();
    // A guest in the admin area is still sent to the login page, as without the mode.
    if (isAdminPath(pathname)) return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
    return maintenanceResponse();
  }

  if (!isAdminPath(pathname) || pathname === LOGIN_PATH) {
    return NextResponse.next();
  }
  if (!(await hasAdminSession(request))) {
    return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Every address except build files and the dev reload channel: admin-only mode has to cover pages, API,
  // uploads and public files. The matcher is fixed at build time, so the mode itself is checked in proxy().
  matcher: ["/((?!_next/static|_next/webpack-hmr).*)"],
};
