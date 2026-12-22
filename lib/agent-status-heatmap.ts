import { toPYTime } from "@/lib/date-filters";
import type { AgentPerformanceItem } from "@/types/botmaker";

/** A gap longer than this between two periods of an agent means she was disconnected. */
const DISCONNECT_MIN_GAP_MS = 60_000;

/** One state period of an agent: a row of agent-performance. */
export interface StatePeriod {
  agentName: string;
  agentEmail: string;
  state: string;
  /** ISO start (checkin). */
  start: string;
  /** ISO end (checkout); undefined while the period is still open. */
  end?: string;
  /** ISO start of her next period when she was disconnected in between. */
  disconnectedUntil?: string;
}

export interface StatusChangeCell {
  /** 0 = Sunday … 6 = Saturday (local Paraguay time). */
  dayOfWeek: number;
  /** 0-23, local Paraguay time. */
  hour: number;
  count: number;
  /** Periods that started in this cell, by agent name and then chronological. */
  periods: StatePeriod[];
}

/**
 * Counts every state change (each `checkin` of agent-performance) by local day
 * of week and hour. Rows Botmaker repeats across date windows are counted once.
 */
export function buildStatusChangeHeatmap(
  items: AgentPerformanceItem[],
): StatusChangeCell[] {
  const seen = new Set<string>();
  const periodsByAgent = new Map<string, StatePeriod[]>();

  for (const item of items) {
    if (!item.checkin || Number.isNaN(Date.parse(item.checkin))) continue;

    const agentEmail = item.agentEmail ?? "";
    const state = item.state ?? "";
    const dedupeKey = `${agentEmail}|${item.checkin}|${state}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const agentKey = agentEmail || item.agentName || "";
    const periods = periodsByAgent.get(agentKey) ?? [];
    periods.push({
      agentName: item.agentName?.trim() || agentEmail || "—",
      agentEmail,
      state,
      start: item.checkin,
      end: item.checkout || undefined,
    });
    periodsByAgent.set(agentKey, periods);
  }

  const cells = new Map<string, StatusChangeCell>();
  for (const periods of periodsByAgent.values()) {
    periods.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    periods.forEach((period, i) => {
      const next = periods[i + 1];
      if (next && period.end && Date.parse(next.start) - Date.parse(period.end) > DISCONNECT_MIN_GAP_MS) {
        period.disconnectedUntil = next.start;
      }

      const local = toPYTime(new Date(period.start));
      const dayOfWeek = local.getDay();
      const hour = local.getHours();
      const key = `${dayOfWeek}-${hour}`;
      let cell = cells.get(key);
      if (!cell) {
        cell = { dayOfWeek, hour, count: 0, periods: [] };
        cells.set(key, cell);
      }
      cell.count++;
      cell.periods.push(period);
    });
  }

  for (const cell of cells.values()) {
    cell.periods.sort(
      (a, b) =>
        a.agentName.localeCompare(b.agentName, "es") ||
        Date.parse(a.start) - Date.parse(b.start),
    );
  }
  return [...cells.values()];
}
