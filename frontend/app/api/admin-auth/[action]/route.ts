import { NextRequest, NextResponse } from "next/server";
import { waitForAdminService } from "@/lib/admin-service";

export const maxDuration = 120;

const unavailableMessage = "The admin service is starting or temporarily unavailable. Please try again shortly.";

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (!["login", "logout"].includes(action)) return NextResponse.json({}, { status: 404 });
  if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({ message: "Invalid origin" }, { status: 403 });
  try {
    const body = action === "login" ? await request.json() : {};
    const apiUrl = process.env.API_INTERNAL_URL || "http://localhost:4000/api";
    // Warm a sleeping service with safe GET requests. Never retry the password POST.
    if (action === "login" && !(await waitForAdminService(apiUrl))) {
      return NextResponse.json({ message: unavailableMessage }, { status: 503 });
    }
    const response = await fetch(`${apiUrl}/auth/admin/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    const payload = await response.json().catch(() => null);
    if (!payload || response.status >= 500) {
      return NextResponse.json({ message: payload?.message || unavailableMessage }, { status: response.status >= 500 ? response.status : 503 });
    }
    const result = NextResponse.json(payload, { status: response.status });
    const cookie = response.headers.get("set-cookie");
    if (cookie) result.headers.set("set-cookie", cookie);
    result.headers.set("Cache-Control", "no-store");
    return result;
  } catch {
    return NextResponse.json({ message: unavailableMessage }, { status: 503 });
  }
}
