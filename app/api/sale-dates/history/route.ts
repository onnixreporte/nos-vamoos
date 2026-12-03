import { BotmakerApiError } from "@/lib/botmaker-server";
import { lookupSaleDatesFromHistory } from "@/lib/sale-history-server";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MAX_CHAT_IDS = 500;
const CHAT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && Number.isFinite(new Date(v).getTime());
}

/**
 * POST { chatIds: string[], from: string, to: string }
 *   → { results: Record<chatId, SaleDateLookup> }
 * Fecha de carga de monto_venta por historial de sesiones, para ventas más
 * viejas que la ventana de 31 días de /chats/variables
 * (ver lib/sale-history-server).
 */
export async function POST(request: NextRequest) {
  const token = process.env.BOTMAKER_ACCESS_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: "BOTMAKER_ACCESS_TOKEN is not configured" },
      { status: 500 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    chatIds?: unknown;
    from?: unknown;
    to?: unknown;
  } | null;
  const chatIds = body?.chatIds;
  if (
    !Array.isArray(chatIds) ||
    chatIds.length > MAX_CHAT_IDS ||
    !chatIds.every((id) => typeof id === "string" && CHAT_ID_RE.test(id))
  ) {
    return NextResponse.json(
      { error: `chatIds must be an array of up to ${MAX_CHAT_IDS} chat ids` },
      { status: 400 },
    );
  }
  const from = body?.from;
  const to = body?.to;
  if (!isIsoDate(from) || !isIsoDate(to)) {
    return NextResponse.json(
      { error: "from and to must be ISO dates" },
      { status: 400 },
    );
  }

  try {
    const results = await lookupSaleDatesFromHistory(
      chatIds as string[],
      from,
      to,
      token,
    );
    return NextResponse.json({ results });
  } catch (err) {
    console.error("[sale-dates/history] Error:", err);
    if (err instanceof BotmakerApiError) {
      return NextResponse.json(
        { error: err.message, details: err.details },
        { status: err.status >= 500 ? 502 : err.status },
      );
    }
    return NextResponse.json(
      { error: "Failed to fetch sale history" },
      { status: 502 },
    );
  }
}
