import { NextRequest, NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/backend-config";
import { backendAuthHeaders } from "@/lib/backend-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const signal = AbortSignal.timeout(18_000);
  try {
    const suffix = request.nextUrl.search || "";
    const url = `${BACKEND_URL}/api/notifications/agent${suffix}`;
    const response = await fetch(url, {
      method: "GET",
      headers: backendAuthHeaders(request),
      cache: "no-store",
      signal,
    });
    const data = await response.json().catch(() => ({}));
    if (signal.aborted) return NextResponse.json({ error: "Alerts are temporarily unavailable. Please try again." }, { status: 504 });
    if (!response.ok) {
      console.error("[notifications] agent list failed", { url, status: response.status, body: data });
      return NextResponse.json(
        { error: data?.error || "Failed to load alerts" },
        { status: response.status }
      );
    }
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    if (signal.aborted) return NextResponse.json({ error: "Alerts are temporarily unavailable. Please try again." }, { status: 504 });
    console.error("[notifications] agent list proxy failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load alerts" },
      { status: 500 }
    );
  }
}
