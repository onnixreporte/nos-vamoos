import type { DateFilter } from "@/lib/date-filters";
import { buildTestTypificationChatIds } from "@/lib/dashboard-filters";
import { isTestChat } from "@/lib/test-contacts";
import {
  applySaleAttribution,
  getSaleCandidateIds,
  type SaleDatesResponse,
} from "@/lib/sale-attribution";
import type {
  AgentMetricsItem,
  AgentMetricsPage,
  ChatWithMessagesResponse,
  ChatsPage,
} from "@/types/botmaker";

const MAX_PAGES = 200;

async function fetchChatsList(
  range: DateFilter,
  signal: AbortSignal,
): Promise<ChatWithMessagesResponse[]> {
  const params = new URLSearchParams();
  params.set("from", range.from);
  params.set("to", range.to);
  if (range.longTerm) params.set("long-term-search", "true");
  let url: string | null = `/api/chats?${params.toString()}`;
  const acc: ChatWithMessagesResponse[] = [];
  let pages = 0;
  while (url && pages < MAX_PAGES) {
    pages++;
    const res = await fetch(url, { signal });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error ?? `Error ${res.status}`);
    }
    const page = (await res.json()) as ChatsPage;
    if (page.items?.length) acc.push(...page.items);
    url = page.nextPage
      ? `/api/chats?nextPage=${encodeURIComponent(page.nextPage)}`
      : null;
  }
  return acc;
}

async function fetchAgentMetrics(
  range: DateFilter,
  status: "open" | "closed",
  signal: AbortSignal,
): Promise<AgentMetricsItem[]> {
  const params = new URLSearchParams({
    from: range.from,
    to: range.to,
    "session-status": status,
  });
  let url: string | null = `/api/agent-metrics?${params.toString()}`;
  const acc: AgentMetricsItem[] = [];
  let pages = 0;
  while (url && pages < MAX_PAGES) {
    pages++;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Error ${res.status}`);
    const page = (await res.json()) as AgentMetricsPage;
    if (page.items?.length) acc.push(...page.items);
    url = page.nextPage
      ? `/api/agent-metrics?nextPage=${encodeURIComponent(page.nextPage)}`
      : null;
  }
  return acc;
}

async function fetchMissingChats(
  missingChatIds: string[],
  signal: AbortSignal,
): Promise<ChatWithMessagesResponse[]> {
  const CONCURRENCY = 5;
  const results: ChatWithMessagesResponse[] = [];
  for (let i = 0; i < missingChatIds.length; i += CONCURRENCY) {
    if (signal.aborted) break;
    const batch = missingChatIds.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (chatId) => {
        const res = await fetch(`/api/chats/${chatId}`, { signal });
        if (!res.ok) return null;
        return res.json() as Promise<ChatWithMessagesResponse>;
      }),
    );
    for (const r of settled) {
      if (r.status === "fulfilled" && r.value) results.push(r.value);
    }
  }
  return results;
}

/**
 * Keep chat only if its user-activity timestamp falls within the range.
 * Uses lastUserMessageDatetime as primary signal (last message from client),
 * falls back to creationTime for brand-new chats without user messages yet.
 * Drops chats whose timestamp is missing or outside the range so KPIs and
 * charts stay coherent across the dashboard.
 *
 * Excepción: un chat cuya venta (monto_venta) se cargó dentro del rango se
 * mantiene aunque el cliente haya vuelto a escribir después (si no, la venta
 * se perdería de su mes real).
 */
export function isChatInRange(
  chat: ChatWithMessagesResponse,
  fromIso: string,
  toIso: string,
): boolean {
  const fromMs = new Date(fromIso).getTime();
  const toMs = new Date(toIso).getTime();
  const sale = chat.saleAttribution;
  if (sale?.status === "in_range" && sale.date) {
    const saleMs = new Date(sale.date).getTime();
    if (saleMs >= fromMs && saleMs <= toMs) return true;
  }
  const raw = chat.lastUserMessageDatetime ?? chat.creationTime;
  if (!raw) return false;
  const t = new Date(raw).getTime();
  if (!Number.isFinite(t)) return false;
  return t >= fromMs && t <= toMs;
}

/**
 * Fetch chats matching what /dashboard's "Total Contactos" KPI counts:
 * - chats listados por /api/chats
 * - gap-fill: chats faltantes presentes en agent-metrics
 * - excluye test contacts y test typifications
 * - excluye chats cuyo último mensaje del cliente cae fuera del rango filtrado
 *   (coherencia con chart "Conversaciones en el tiempo")
 */
export async function fetchAllChatsWithGapFill(
  range: DateFilter,
  signal: AbortSignal,
  options?: { gapFill?: boolean },
): Promise<ChatWithMessagesResponse[]> {
  const gapFill = options?.gapFill ?? true;
  const [chatList, openItems, closedItems] = await Promise.all([
    fetchChatsList(range, signal),
    fetchAgentMetrics(range, "open", signal),
    fetchAgentMetrics(range, "closed", signal),
  ]);
  const allAgentItems = [...closedItems, ...openItems];
  let finalChats = chatList.filter((c) => !isTestChat(c));
  if (gapFill) {
    const existingIds = new Set(chatList.map((c) => c.chat.chatId));
    const missingIds = [
      ...new Set(
        allAgentItems.map((i) => i.chatId).filter((id): id is string => !!id),
      ),
    ].filter((id) => !existingIds.has(id));
    if (missingIds.length > 0) {
      const extra = await fetchMissingChats(missingIds, signal);
      finalChats = [...finalChats, ...extra.filter((c) => !isTestChat(c))];
    }
  }
  const testTypIds = buildTestTypificationChatIds(allAgentItems);
  if (testTypIds.size > 0) {
    finalChats = finalChats.filter((c) => !testTypIds.has(c.chat.chatId));
  }
  finalChats = finalChats.filter((c) => isChatInRange(c, range.from, range.to));
  return finalChats;
}

const SALE_DATES_CHUNK = 100;
// Una sola llamada por carga en la práctica: cada llamada lee el historial de
// sesiones del período (cacheado en el servidor).
const SALE_HISTORY_CHUNK = 500;

/**
 * Atribuye las ventas del snapshot al rango según la fecha real de carga de
 * monto_venta (/api/sale-dates → Botmaker /chats/variables, consulta en vivo;
 * para ventas anteriores a la ventana de 31 días, /api/sale-dates/history →
 * historial de sesiones).
 * Devuelve los chats con `saleAttribution` y monto_venta quitado donde la
 * venta no pertenece al rango, más el inicio de la ventana verificable.
 */
export async function attributeSalesToRange(
  chats: ChatWithMessagesResponse[],
  range: Pick<DateFilter, "from" | "to">,
  signal: AbortSignal,
): Promise<{ chats: ChatWithMessagesResponse[]; windowFrom: string }> {
  const ids = getSaleCandidateIds(chats);
  const merged: SaleDatesResponse = {
    windowFrom: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
    windowTo: new Date().toISOString(),
    results: {},
  };
  for (let i = 0; i < ids.length; i += SALE_DATES_CHUNK) {
    const res = await fetch("/api/sale-dates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatIds: ids.slice(i, i + SALE_DATES_CHUNK) }),
      signal,
    });
    if (!res.ok) {
      // Sin fechas → applySaleAttribution marca esas ventas como "error"
      // (no se cuentan ni se les inventa fecha).
      console.error(`[sale-dates] Error ${res.status}`);
      continue;
    }
    const page = (await res.json()) as SaleDatesResponse;
    merged.windowFrom = page.windowFrom;
    merged.windowTo = page.windowTo;
    Object.assign(merged.results, page.results);
  }

  // Ventas cargadas antes de la ventana de 31 días: si el rango llega a esas
  // fechas, ubicarlas con el historial de sesiones (/api/sale-dates/history).
  const pendingIds = Object.entries(merged.results)
    .filter(([, r]) => r.status === "not_in_window")
    .map(([id]) => id);
  if (
    pendingIds.length > 0 &&
    new Date(range.from).getTime() < new Date(merged.windowFrom).getTime()
  ) {
    for (let i = 0; i < pendingIds.length; i += SALE_HISTORY_CHUNK) {
      const chunk = pendingIds.slice(i, i + SALE_HISTORY_CHUNK);
      const res = await fetch("/api/sale-dates/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatIds: chunk, from: range.from, to: range.to }),
        signal,
      });
      if (!res.ok) {
        // Sin historial no se puede ubicar la venta: se marca como error
        // (no se cuenta y el aviso sugiere refrescar).
        console.error(`[sale-dates/history] Error ${res.status}`);
        for (const id of chunk) {
          merged.results[id] = { status: "error", httpStatus: res.status };
        }
        continue;
      }
      const page = (await res.json()) as {
        results: SaleDatesResponse["results"];
      };
      Object.assign(merged.results, page.results);
    }
  }

  return {
    chats: applySaleAttribution(chats, merged, range.from, range.to),
    windowFrom: merged.windowFrom,
  };
}
