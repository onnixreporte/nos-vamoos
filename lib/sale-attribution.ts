/**
 * Atribución de ventas por fecha real de carga de monto_venta.
 *
 * Problema: `variables` de /chats es un SNAPSHOT sin fecha. monto_venta queda
 * en el chat para siempre, así que un chat con actividad en el mes X (cliente
 * que vuelve a escribir) arrastraba una venta de meses anteriores al mes X.
 *
 * Solución (dos fuentes, ambas en vivo y sin persistencia):
 * 1. GET /chats/variables → `date` exacta de la asignación de monto_venta.
 *    Botmaker solo la informa para los últimos 31 días.
 * 2. Para ventas más viejas que esa ventana: GET /sessions con
 *    include-variables, que trae el estado de las variables al final de cada
 *    sesión y no tiene límite de antigüedad. La venta se ubica en la primera
 *    sesión del chat donde aparece monto_venta (fecha = inicio de esa sesión).
 *    Ver deriveSaleDatesFromSessions y lib/sale-history-server.
 *
 * Módulo puro (sin imports de runtime): lo usan cliente y servidor.
 */
import type {
  ChatWithMessagesResponse,
  SaleAttribution,
} from "@/types/botmaker";

/** Resultado de buscar la fecha de carga de monto_venta para un chat. */
export type SaleDateLookup =
  /** Fecha exacta (/chats/variables, últimos 31 días). */
  | { status: "verified"; date: string; value: string }
  /** Fecha estimada por historial de sesiones: inicio de la sesión donde apareció. */
  | { status: "estimated"; date: string }
  /** El historial de sesiones muestra que la venta no se cargó dentro del rango. */
  | { status: "outside_range" }
  /** Sin asignación en la ventana de 31 días (y sin historial concluyente). */
  | { status: "not_in_window" }
  | { status: "error"; httpStatus?: number };

export interface SaleDatesResponse {
  /** Inicio de la ventana consultada (ISO). Antes de esto no hay fechas verificables. */
  windowFrom: string;
  windowTo: string;
  results: Record<string, SaleDateLookup>;
}

function parseNum(s: string | undefined): number {
  if (s == null || s === "") return 0;
  const n = Number(String(s).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Venta según el snapshot: monto_venta > 0 (mismo criterio que sales-aggregation). */
export function hasSnapshotSale(chat: ChatWithMessagesResponse): boolean {
  return parseNum(chat.variables?.monto_venta) > 0;
}

export function getSaleCandidateIds(chats: ChatWithMessagesResponse[]): string[] {
  const ids = new Set<string>();
  for (const c of chats) {
    if (c.chat?.chatId && hasSnapshotSale(c)) ids.add(c.chat.chatId);
  }
  return [...ids];
}

/** "Monto de venta" / "monto_venta" / "Monto venta" → "monto_de_venta" / "monto_venta". */
function normalizeVariableKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const MONTO_VENTA_KEYS = new Set(["monto_venta", "monto_de_venta"]);

/** La variable puede venir identificada por `id` o por `name`: matchear ambos. */
export function isMontoVentaVariable(item: { id?: string; name?: string }): boolean {
  return [item.id, item.name].some(
    (k) => !!k && MONTO_VENTA_KEYS.has(normalizeVariableKey(k)),
  );
}

function stripSale(
  chat: ChatWithMessagesResponse,
  attribution: SaleAttribution,
): ChatWithMessagesResponse {
  const variables = { ...(chat.variables ?? {}) };
  delete variables.monto_venta;
  return { ...chat, variables, saleAttribution: attribution };
}

/**
 * Deja monto_venta solo en los chats cuya venta se cargó dentro de [from, to].
 * Al resto se le quita monto_venta (no cuenta como venta en este rango) y se
 * registra el motivo en `saleAttribution`. Montos y demás variables intactos.
 */
export function applySaleAttribution(
  chats: ChatWithMessagesResponse[],
  saleDates: SaleDatesResponse,
  fromIso: string,
  toIso: string,
): ChatWithMessagesResponse[] {
  const fromMs = new Date(fromIso).getTime();
  const toMs = new Date(toIso).getTime();
  const windowFromMs = new Date(saleDates.windowFrom).getTime();
  // Si el rango arranca antes de la ventana, una venta sin asignación en la
  // ventana podría ser del rango o no: no es verificable.
  const rangeBeforeWindow = fromMs < windowFromMs;

  return chats.map((chat) => {
    if (!hasSnapshotSale(chat)) return chat;
    const snapshotAmount = chat.variables?.monto_venta ?? "";
    const lookup = saleDates.results[chat.chat.chatId];

    if (!lookup || lookup.status === "error") {
      return stripSale(chat, { status: "error", snapshotAmount });
    }
    if (lookup.status === "not_in_window") {
      return stripSale(chat, {
        status: rangeBeforeWindow ? "unverifiable" : "other_period",
        snapshotAmount,
      });
    }
    if (lookup.status === "outside_range") {
      return stripSale(chat, { status: "other_period", snapshotAmount });
    }
    const estimated = lookup.status === "estimated";
    const t = new Date(lookup.date).getTime();
    if (Number.isFinite(t) && t >= fromMs && t <= toMs) {
      return {
        ...chat,
        saleAttribution: {
          status: "in_range",
          date: lookup.date,
          snapshotAmount,
          ...(estimated ? { estimated: true } : {}),
        },
      };
    }
    return stripSale(chat, {
      status: "other_period",
      date: lookup.date,
      snapshotAmount,
      ...(estimated ? { estimated: true } : {}),
    });
  });
}

/** Estado de monto_venta al final de una sesión (GET /sessions include-variables). */
export interface SessionSaleSnapshot {
  chatId: string;
  /** Inicio de la sesión (ms). */
  startMs: number;
  /** monto_venta al final de la sesión, tal como viene de Botmaker. */
  montoVenta?: string;
  /** Creación del chat (ms), si Botmaker la informa. */
  chatCreationMs?: number;
}

/**
 * Ubica la carga de monto_venta en el historial de sesiones.
 *
 * `sessions` son las sesiones que empezaron dentro de [lookbackFrom, X] con su
 * estado final de variables (acumulado: una vez cargado, monto_venta aparece en
 * todas las sesiones siguientes). Para cada chat:
 * - Primera sesión con monto > 0 precedida por una sin monto → la venta se
 *   cargó en esa sesión: fecha estimada = su inicio.
 * - Primera sesión observada ya con monto:
 *     · empezó antes de `fromIso` → la venta es anterior al rango;
 *     · empezó dentro del rango y el chat se creó dentro del período observado
 *       → es su primera sesión: la venta se cargó ahí;
 *     · si no, no se sabe si el monto ya venía de antes → not_in_window
 *       (queda como no verificable).
 * - Sesiones observadas, ninguna con monto → no se cargó en el período → fuera.
 * - Ninguna sesión observada → no hay evidencia → not_in_window.
 *
 * Solo se usa para chats cuya venta NO aparece en /chats/variables (cargada
 * antes de la ventana de 31 días).
 */
export function deriveSaleDatesFromSessions(
  chatIds: string[],
  sessions: SessionSaleSnapshot[],
  fromIso: string,
  lookbackFromIso: string,
): Record<string, SaleDateLookup> {
  const fromMs = new Date(fromIso).getTime();
  const lookbackMs = new Date(lookbackFromIso).getTime();
  const wanted = new Set(chatIds);
  const byChat = new Map<string, SessionSaleSnapshot[]>();
  for (const s of sessions) {
    if (!wanted.has(s.chatId) || !Number.isFinite(s.startMs)) continue;
    const list = byChat.get(s.chatId);
    if (list) list.push(s);
    else byChat.set(s.chatId, [s]);
  }

  const results: Record<string, SaleDateLookup> = {};
  for (const id of wanted) {
    const list = (byChat.get(id) ?? []).sort((a, b) => a.startMs - b.startMs);
    if (list.length === 0) {
      results[id] = { status: "not_in_window" };
      continue;
    }
    const idx = list.findIndex((s) => parseNum(s.montoVenta) > 0);
    if (idx === -1) {
      results[id] = { status: "outside_range" };
      continue;
    }
    const first = list[idx];
    const date = new Date(first.startMs).toISOString();
    if (idx > 0) {
      results[id] = { status: "estimated", date };
    } else if (first.startMs < fromMs) {
      results[id] = { status: "outside_range" };
    } else if (first.chatCreationMs != null && first.chatCreationMs >= lookbackMs) {
      results[id] = { status: "estimated", date };
    } else {
      results[id] = { status: "not_in_window" };
    }
  }
  return results;
}

export interface SaleAttributionSummary {
  windowFrom: string;
  /** El rango filtrado empieza antes de la ventana verificable de 31 días. */
  rangeBeforeWindow: boolean;
  inRange: number;
  unverifiable: number;
  errors: number;
}

export function summarizeSaleAttribution(
  chats: ChatWithMessagesResponse[],
  windowFrom: string,
  fromIso: string,
): SaleAttributionSummary {
  let inRange = 0;
  let unverifiable = 0;
  let errors = 0;
  for (const c of chats) {
    const s = c.saleAttribution?.status;
    if (s === "in_range") inRange++;
    else if (s === "unverifiable") unverifiable++;
    else if (s === "error") errors++;
  }
  return {
    windowFrom,
    rangeBeforeWindow: new Date(fromIso).getTime() < new Date(windowFrom).getTime(),
    inRange,
    unverifiable,
    errors,
  };
}
