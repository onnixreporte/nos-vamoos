import { toPYTime } from "@/lib/date-filters";
import type { AgentPerformanceItem } from "@/types/botmaker";

/** Latest state change of one agent inside a heatmap cell (for the tooltip). */
export interface AgentStateChangeSummary {
  agentName: string;
  agentEmail: string;
  changes: number;
  lastAt: string;
  lastState: string;
}

export interface StatusChangeCell {
  /** 0 = Sunday … 6 = Saturday (local Paraguay time). */
  dayOfWeek: number;
  /** 0-23, local Paraguay time. */
  hour: number;
  count: number;
  /** Agents that changed state in this cell, most recent change first. */
  agents: AgentStateChangeSummary[];
}

/**
 * Counts every state change (each `checkin` of agent-performance) by local day
 * of week and hour. Rows Botmaker repeats across date windows are counted once.
 */
export function buildStatusChangeHeatmap(
  items: AgentPerformanceItem[],
): StatusChangeCell[] {
  const seen = new Set<string>();
  const cells = new Map<string, StatusChangeCell>();

  for (const item of items) {
    const ms = item.checkin ? Date.parse(item.checkin) : NaN;
    if (Number.isNaN(ms)) continue;

    const agentEmail = item.agentEmail ?? "";
    const state = item.state ?? "";
    const dedupeKey = `${agentEmail}|${item.checkin}|${state}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const local = toPYTime(new Date(ms));
    const dayOfWeek = local.getDay();
    const hour = local.getHours();
    const key = `${dayOfWeek}-${hour}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { dayOfWeek, hour, count: 0, agents: [] };
      cells.set(key, cell);
    }
    cell.count++;

    const agentKey = agentEmail || item.agentName || "";
    let agent = cell.agents.find((a) => (a.agentEmail || a.agentName) === agentKey);
    if (!agent) {
      agent = {
        agentName: item.agentName?.trim() || agentEmail || "—",
        agentEmail,
        changes: 0,
        lastAt: item.checkin!,
        lastState: state,
      };
      cell.agents.push(agent);
    }
    agent.changes++;
    if (ms > Date.parse(agent.lastAt)) {
      agent.lastAt = item.checkin!;
      agent.lastState = state;
    }
  }

  for (const cell of cells.values()) {
    cell.agents.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  }
  return [...cells.values()];
}
