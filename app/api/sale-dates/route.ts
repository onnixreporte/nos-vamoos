import { lookupSaleDates } from "@/lib/sale-dates-server";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MAX_CHAT_IDS = 500;
const CHAT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * POST { chatIds: string[] } → SaleDatesResponse
 * Fecha real de carga de monto_venta por chat (ver lib/sale-dates-server).
 */
export async function POST(request: NextRequest) {
  const token = process.env.BOTMAKER_ACCESS_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: "BOTMAKER_ACCESS_TOKEN is not configured" },
      { status: 500 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { chatIds?: unknown }
    | null;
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

  const result = await lookupSaleDates(chatIds as string[], token);
  return NextResponse.json(result);
}
