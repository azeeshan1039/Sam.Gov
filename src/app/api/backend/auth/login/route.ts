import { NextRequest, NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/backend-config";
import { authenticatedResponse } from "@/lib/backend-auth";

export async function POST(request: NextRequest) {
  const signal = AbortSignal.timeout(25_000);
  try {
    const body = await request.json();
    const response = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    if (signal.aborted) {
      return NextResponse.json({ error: "Login service is taking too long. Please try again shortly." }, { status: 504 });
    }
    if (!response.ok) {
      return NextResponse.json(
        { error: data?.error || "Failed to login" },
        { status: response.status }
      );
    }

    const token = String(data?.token || "");
    if (!token) {
      return NextResponse.json({ error: "Backend did not issue a session." }, { status: 502 });
    }
    return authenticatedResponse({ user: data.user }, token, response.status);
  } catch (error) {
    if (signal.aborted) {
      return NextResponse.json({ error: "Login service is taking too long. Please try again shortly." }, { status: 504 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to login" },
      { status: 500 }
    );
  }
}
