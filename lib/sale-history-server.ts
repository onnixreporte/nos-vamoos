/**
 * Server-side: fecha de carga de monto_venta para ventas más viejas que la
 * ventana de 31 días de /chats/variables, usando el historial de sesiones.
 *
 * GET /sessions (Botmaker v2.0) con include-variables devuelve el estado final
 * de las variables de cada sesión y, con long-term-search, no tiene límite de
 * antigüedad. Ver deriveSaleDatesFromSessions (lib/sale-attribution) para cómo
 * se ubica la venta.
 *
 * Costo: Botmaker cobra este endpoint como consumo de "BI data sources". Por
 * eso solo se consulta cuando el rango filtrado empieza antes de la ventana y
 * hay ventas sin fecha en ella, y se cachea en memoria por período consultado
 * (los datos son de hace más de 31 días: no cambian).
 */
import { fetchAllBotmakerItems } from "@/lib/botmaker-server";
import { saleDateWindow } from "@/lib/sale-dates-server";
import {
  deriveSaleDatesFromSessions,
  type SaleDateLookup,
  type SessionSaleSnapshot,
} from "@/lib/sale-attribution";

const BOTMAKER_SESSIONS_URL = "https://api.botmaker.com/v2.0/sessions";

/** Días antes del rango en los que se buscan sesiones previas del chat. */
export const SALE_HISTORY_LOOKBACK_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 6;

interface RawSession {
  id?: string;
  creationTime?: string;
  variables?: Record<string, string>;
  chat?: {
    chat?: { chatId?: string };
    creationTime?: string;
    variables?: Record<string, string>;
  };
}

const cache = new Map<
  string,
  { at: number; promise: Promise<SessionSaleSnapshot[]> }
>();

/**
 * Período de sesiones a consultar para un rango, o null si el rango no
 * necesita historial (empieza dentro de la ventana de /chats/variables).
 *
 * - from: inicio del rango menos SALE_HISTORY_LOOKBACK_DAYS (para ver si el
 *   chat ya tenía monto antes del rango).
 * - to: fin del rango, recortado al inicio de la ventana redondeado al día
 *   siguiente (UTC). Una venta sin fecha en la ventana se cargó antes de su
 *   inicio, así que las sesiones posteriores no aportan; redondear mantiene
 *   estable la clave de caché durante el día.
 */
export function saleHistoryQueryRange(
  rangeFromIso: string,
  rangeToIso: string,
  windowFromIso: string,
): { from: string; to: string } | null {
  const fromMs = new Date(rangeFromIso).getTime();
  const toMs = new Date(rangeToIso).getTime();
  const windowMs = new Date(windowFromIso).getTime();
  if (![fromMs, toMs, windowMs].every(Number.isFinite)) return null;
  if (fromMs >= windowMs) return null;
  const qFrom = fromMs - SALE_HISTORY_LOOKBACK_DAYS * DAY_MS;
  const qTo = Math.min(toMs, Math.ceil(windowMs / DAY_MS) * DAY_MS);
  if (qTo <= qFrom) return null;
  return {
    from: new Date(qFrom).toISOString(),
    to: new Date(qTo).toISOString(),
  };
}

function toSnapshots(items: unknown[]): SessionSaleSnapshot[] {
  const seen = new Set<string>();
  const out: SessionSaleSnapshot[] = [];
  for (const raw of items as RawSession[]) {
    const chatId = raw.chat?.chat?.chatId;
    if (!chatId || !raw.creationTime) continue;
    if (raw.id) {
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
    }
    const vars = raw.chat?.variables ?? raw.variables;
    const created = raw.chat?.creationTime
      ? new Date(raw.chat.creationTime).getTime()
      : NaN;
    out.push({
      chatId,
      startMs: new Date(raw.creationTime).getTime(),
      montoVenta: vars?.monto_venta,
      ...(Number.isFinite(created) ? { chatCreationMs: created } : {}),
    });
  }
  return out;
}

async function fetchSessionSnapshots(
  from: string,
  to: string,
  token: string,
): Promise<SessionSaleSnapshot[]> {
  const baseUrl = new URL(BOTMAKER_SESSIONS_URL);
  baseUrl.searchParams.set("long-term-search", "true");
  baseUrl.searchParams.set("include-open-sessions", "true");
  baseUrl.searchParams.set("include-variables", "true");
  baseUrl.searchParams.set("include-events", "false");
  baseUrl.searchParams.set("include-messages", "false");
  baseUrl.searchParams.set("include-ai-analysis", "false");
  baseUrl.searchParams.set("timestamp-precision", "milliseconds");
  const items = await fetchAllBotmakerItems({
    baseUrl,
    token,
    from,
    to,
    label: "sale-history",
  });
  return toSnapshots(items);
}

function getSessionSnapshots(
  from: string,
  to: string,
  token: string,
): Promise<SessionSaleSnapshot[]> {
  const key = `${from}|${to}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.promise;

  const promise = fetchSessionSnapshots(from, to, token);
  cache.set(key, { at: now, promise });
  // Un fallo no queda cacheado.
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
  });
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return promise;
}

/**
 * Fechas de carga de monto_venta según el historial de sesiones, para chats
 * cuya venta no aparece en /chats/variables. Devuelve {} si el rango empieza
 * dentro de la ventana de 31 días (no hace falta historial).
 * Lanza BotmakerApiError si Botmaker falla.
 */
export async function lookupSaleDatesFromHistory(
  chatIds: string[],
  rangeFromIso: string,
  rangeToIso: string,
  token: string,
): Promise<Record<string, SaleDateLookup>> {
  const window = saleDateWindow();
  const q = saleHistoryQueryRange(rangeFromIso, rangeToIso, window.from);
  if (!q || chatIds.length === 0) return {};
  const sessions = await getSessionSnapshots(q.from, q.to, token);
  return deriveSaleDatesFromSessions(chatIds, sessions, rangeFromIso, q.from);
}
