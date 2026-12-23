import { toPYTime } from "@/lib/date-filters";
import type { AgentPerformanceItem } from "@/types/botmaker";

/**
 * Gaps up to this long between two periods are not a disconnection, and a period
 * that resumes the same state within it is the same period (Botmaker cuts long
 * sessions every 60 minutes).
 */
const CONTINUITY_GAP_MS = 60_000;

/** One state period of an agent, built from one or more agent-performance rows. */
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

export interface AgentStateSummary {
  agentName: string;
  agentEmail: string;
  /** Chronological. */
  periods: StatePeriod[];
  changes: number;
  /** Disconnections that start and end on the same local day. */
  disconnections: number;
  disconnectedMs: number;
  timeByState: Record<string, number>;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** yyyy-MM-dd of an ISO instant in Paraguay. */
export function localDayKey(iso: string): string {
  const d = toPYTime(new Date(iso));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** True when the period is followed by a disconnection within the same local day. */
export function disconnectedSameDay(period: StatePeriod): boolean {
  return (
    !!period.end &&
    !!period.disconnectedUntil &&
    localDayKey(period.end) === localDayKey(period.disconnectedUntil)
  );
}

/**
 * One chronological list of periods per agent. Rows Botmaker repeats across date
 * windows are counted once, and a row that resumes the previous state within a
 * minute extends that period instead of being a new state change.
 */
export function buildAgentPeriods(items: AgentPerformanceItem[]): StatePeriod[][] {
  const seen = new Set<string>();
  const rowsByAgent = new Map<string, AgentPerformanceItem[]>();

  for (const item of items) {
    if (!item.checkin || Number.isNaN(Date.parse(item.checkin))) continue;
    const dedupeKey = `${item.agentEmail ?? ""}|${item.checkin}|${item.state ?? ""}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const agentKey = item.agentEmail || item.agentName || "";
    rowsByAgent.set(agentKey, [...(rowsByAgent.get(agentKey) ?? []), item]);
  }

  return [...rowsByAgent.values()].map((rows) => {
    rows.sort((a, b) => Date.parse(a.checkin!) - Date.parse(b.checkin!));
    const periods: StatePeriod[] = [];
    for (const row of rows) {
      const state = row.state ?? "";
      const last = periods.at(-1);
      if (
        last?.end &&
        last.state === state &&
        Date.parse(row.checkin!) - Date.parse(last.end) <= CONTINUITY_GAP_MS
      ) {
        if (!row.checkout) last.end = undefined;
        else if (Date.parse(row.checkout) > Date.parse(last.end)) last.end = row.checkout;
        continue;
      }
      periods.push({
        agentName: row.agentName?.trim() || row.agentEmail || "—",
        agentEmail: row.agentEmail ?? "",
        state,
        start: row.checkin!,
        end: row.checkout || undefined,
      });
    }

    periods.forEach((period, i) => {
      const next = periods[i + 1];
      if (
        next &&
        period.end &&
        Date.parse(next.start) - Date.parse(period.end) > CONTINUITY_GAP_MS
      ) {
        period.disconnectedUntil = next.start;
      }
    });
    return periods;
  });
}

/** Counts every state change (the start of each period) by local day of week and hour. */
export function buildStatusChangeHeatmap(agentPeriods: StatePeriod[][]): StatusChangeCell[] {
  const cells = new Map<string, StatusChangeCell>();
  for (const period of agentPeriods.flat()) {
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

/** Totals per agent for the heatmap by agent, most state changes first. */
export function summarizeAgentPeriods(agentPeriods: StatePeriod[][]): AgentStateSummary[] {
  return agentPeriods
    .filter((periods) => periods.length > 0)
    .map((periods) => {
      const timeByState: Record<string, number> = {};
      let disconnections = 0;
      let disconnectedMs = 0;
      for (const p of periods) {
        if (p.end) {
          timeByState[p.state] =
            (timeByState[p.state] ?? 0) + Date.parse(p.end) - Date.parse(p.start);
        }
        if (disconnectedSameDay(p)) {
          disconnections++;
          disconnectedMs += Date.parse(p.disconnectedUntil!) - Date.parse(p.end!);
        }
      }
      return {
        agentName: periods[0].agentName,
        agentEmail: periods[0].agentEmail,
        periods,
        changes: periods.length,
        disconnections,
        disconnectedMs,
        timeByState,
      };
    })
    .sort((a, b) => b.changes - a.changes || a.agentName.localeCompare(b.agentName, "es"));
}
