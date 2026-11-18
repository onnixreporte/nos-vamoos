/**
 * Server-side: fecha real de carga de monto_venta vía
 * GET /chats/variables?chat-id=&from=&to= (Botmaker v2.0).
 *
 * Devuelve la ÚLTIMA asignación de cada variable dentro de la ventana, con
 * `date`. Límite de Botmaker: `from` no puede ser más antiguo que 31 días
 * (400 INVALID_DATETIME_INTERVAL). Sin persistencia: se consulta en cada carga;
 * el único cache es el dedupe de chatIds dentro del request.
 */
import { fetchWithRetry } from "@/lib/fetch-with-retry";
import {
  isMontoVentaVariable,
  type SaleDateLookup,
  type SaleDatesResponse,
} from "@/lib/sale-attribution";

export const BOTMAKER_CHAT_VARIABLES_URL =
  "https://api.botmaker.com/v2.0/chats/variables";

const WINDOW_DAYS = 31;
// Margen para no pisar el límite exacto de 31 días (latencia / relojes).
const WINDOW_SAFETY_MS = 10 * 60 * 1000;
const CONCURRENCY = 5;

interface ChatVariableItem {
  id?: string;
  name?: string;
  type?: string;
  value?: string;
  date?: string;
}

export function saleDateWindow(now: Date = new Date()): { from: string; to: string } {
  const toMs = now.getTime();
  return {
    from: new Date(toMs - WINDOW_DAYS * 24 * 60 * 60 * 1000 + WINDOW_SAFETY_MS).toISOString(),
    to: new Date(toMs).toISOString(),
  };
}

async function lookupOne(
  chatId: string,
  window: { from: string; to: string },
  token: string,
): Promise<SaleDateLookup> {
  const url = new URL(BOTMAKER_CHAT_VARIABLES_URL);
  url.searchParams.set("chat-id", chatId);
  url.searchParams.set("from", window.from);
  url.searchParams.set("to", window.to);
  try {
    const res = await fetchWithRetry(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "access-token": token },
      timeoutMs: 30_000,
    });
    if (!res.ok) {
      console.error(
        `[sale-dates] ${chatId}: Botmaker ${res.status}`,
        await res.text().catch(() => ""),
      );
      return { status: "error", httpStatus: res.status };
    }
    const body = (await res.json()) as { items?: ChatVariableItem[] };
    const item = body.items?.find(isMontoVentaVariable);
    if (!item?.date) return { status: "not_in_window" };
    return { status: "verified", date: item.date, value: item.value ?? "" };
  } catch (err) {
    console.error(`[sale-dates] ${chatId}:`, err);
    return { status: "error" };
  }
}

export async function lookupSaleDates(
  chatIds: string[],
  token: string,
): Promise<SaleDatesResponse> {
  const window = saleDateWindow();
  const unique = [...new Set(chatIds)];
  const results: Record<string, SaleDateLookup> = {};
  for (let i = 0; i < unique.length; i += CONCURRENCY) {
    const batch = unique.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      batch.map((id) => lookupOne(id, window, token)),
    );
    batch.forEach((id, j) => {
      results[id] = settled[j];
    });
  }
  return { windowFrom: window.from, windowTo: window.to, results };
}
