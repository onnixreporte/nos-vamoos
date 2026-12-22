import {
  BOTMAKER_AGENT_PERFORMANCE_URL,
  BotmakerApiError,
  fetchAllBotmakerItems,
} from "@/lib/botmaker-server";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Botmaker charges BI data source costs on every call to agent-performance, so
 * the full response is cached on Vercel's CDN, keyed by the from/to URL. Each
 * entry is a complete snapshot of its range and is replaced whole when it
 * expires, never merged.
 * - Range ending more than an hour ago: its data no longer changes, 24 h.
 * - Range reaching the present ("Hoy", "Semana", "Mes"): 5 min.
 */
const CLOSED_RANGE_CACHE = "public, s-maxage=86400";
const LIVE_RANGE_CACHE = "public, s-maxage=300, stale-while-revalidate=300";
const LATE_DATA_MARGIN_MS = 60 * 60 * 1000;

export async function GET(request: NextRequest) {
  const token = process.env.BOTMAKER_ACCESS_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: "BOTMAKER_ACCESS_TOKEN is not configured" },
      { status: 500 }
    );
  }

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  // Without from/to Botmaker silently returns only the last hour.
  if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return NextResponse.json(
      { error: "from and to are required ISO dates" },
      { status: 400 }
    );
  }

  try {
    const items = await fetchAllBotmakerItems({
      baseUrl: new URL(BOTMAKER_AGENT_PERFORMANCE_URL),
      token,
      from,
      to,
      label: "agent-performance",
    });

    const isClosedRange = Date.parse(to) < Date.now() - LATE_DATA_MARGIN_MS;
    return NextResponse.json(
      { items, nextPage: null },
      {
        headers: {
          "Cache-Control": isClosedRange ? CLOSED_RANGE_CACHE : LIVE_RANGE_CACHE,
        },
      }
    );
  } catch (err) {
    if (err instanceof BotmakerApiError) {
      console.error("[agent-performance] Error", err.status, err.details);
      return NextResponse.json(
        { error: err.message, details: err.details },
        { status: err.status >= 500 ? 502 : err.status }
      );
    }
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to fetch agent performance", details: message },
      { status: 502 }
    );
  }
}
