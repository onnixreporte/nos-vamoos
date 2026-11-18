/**
 * Atribución de ventas por fecha real de carga de monto_venta.
 *
 * Problema: `variables` de /chats es un SNAPSHOT sin fecha. monto_venta queda
 * en el chat para siempre, así que un chat con actividad en el mes X (cliente
 * que vuelve a escribir) arrastraba una venta de meses anteriores al mes X.
 *
 * Solución: la fecha de venta es la `date` de la asignación de monto_venta que
 * devuelve GET /chats/variables (consulta en vivo, sin persistencia). Esa API
 * solo mira los últimos 31 días: si la asignación no aparece, la venta es más
 * vieja que la ventana y no se le inventa fecha.
 *
 * Módulo puro (sin imports de runtime): lo usan cliente y servidor.
 */
import type {
  ChatWithMessagesResponse,
  SaleAttribution,
} from "@/types/botmaker";

/** Resultado de buscar monto_venta en /chats/variables para un chat. */
export type SaleDateLookup =
  | { status: "verified"; date: string; value: string }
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
    const t = new Date(lookup.date).getTime();
    if (Number.isFinite(t) && t >= fromMs && t <= toMs) {
      return {
        ...chat,
        saleAttribution: { status: "in_range", date: lookup.date, snapshotAmount },
      };
    }
    return stripSale(chat, {
      status: "other_period",
      date: lookup.date,
      snapshotAmount,
    });
  });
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
