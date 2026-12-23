"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AgentKpiCards } from "@/components/agentes/agent-kpi-cards";
import { AgentsTable } from "@/components/agentes/agents-table";
import { AgentStatusByAgent } from "@/components/agentes/agent-status-by-agent";
import { AgentStatusHeatmap } from "@/components/agentes/agent-status-heatmap";
import { DateFilterBar } from "@/components/filters/date-filter-bar";
import { useRefreshContext } from "@/store/refresh-context";
import { aggregateByAgent } from "@/lib/agent-aggregation";
import {
  buildAgentPeriods,
  buildStatusChangeHeatmap,
  summarizeAgentPeriods,
} from "@/lib/agent-status-heatmap";
import { type DateFilter } from "@/lib/date-filters";
import { usePersistedFilter } from "@/hooks/use-persisted-filter";
import { getCachedPageData, setCachedPageData } from "@/lib/page-data-cache";
import {
  buildAdditionalFilterOptions,
  buildTestTypificationChatIds,
  DEFAULT_ADDITIONAL_FILTERS,
  EXCLUDED_AGENT_EMAIL_DOMAIN,
  EXCLUDED_AGENT_NAMES,
  normalizeTypification,
} from "@/lib/dashboard-filters";
import type {
  AgentListItem,
  AgentMetricsItem,
  AgentMetricsPage,
  AgentPerformanceItem,
  AgentSummary,
  AgentsListPage,
} from "@/types/botmaker";

function emptySummaryFromAgent(a: AgentListItem): AgentSummary {
  const name = (a.name ?? a.email ?? a.id ?? "").trim() || "—";
  const queue = a.queues?.[0] ?? "";
  return {
    agentId: a.id,
    agentName: name,
    queue,
    totalConversations: 0,
    closedConversations: 0,
    openConversations: 0,
    onHold: 0,
    avgFirstResponseMs: 0,
    avgAttendingTimeMs: 0,
    totalResponses: 0,
    transfersIn: 0,
    transfersOut: 0,
    closedWithNoMessages: 0,
    timeouts: 0,
    typifications: {},
    topTypification: "—",
    isOnline: a.isOnline,
    status: a.status,
  };
}

export default function AgentesPage() {
  const [agentsList, setAgentsList] = useState<AgentListItem[]>([]);
  const [rawItems, setRawItems] = useState<AgentMetricsItem[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);
  const [loadingMetrics, setLoadingMetrics] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [appliedFilter, setAppliedFilter] = usePersistedFilter("filter:agentes", "yesterday");
  const [debouncedFilter, setDebouncedFilter] = useState<DateFilter | null>(
    appliedFilter,
  );
  const [additionalFilters, setAdditionalFilters] = useState(
    DEFAULT_ADDITIONAL_FILTERS,
  );
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const lastRefreshAgentsRef = useRef(0);
  const lastRefreshMetricsRef = useRef(0);
  const [perfItems, setPerfItems] = useState<AgentPerformanceItem[]>([]);
  const [loadingPerf, setLoadingPerf] = useState(true);
  const [perfError, setPerfError] = useState<string | null>(null);
  const lastRefreshPerfRef = useRef(0);

  const { registerRefresh, unregisterRefresh } = useRefreshContext();
  useEffect(() => {
    registerRefresh(() => setRefreshTrigger((t) => t + 1));
    return unregisterRefresh;
  }, [registerRefresh, unregisterRefresh]);

  // Fetch all agents (list with isOnline, status) — no date filter
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setError(null);
    setLoadingAgents(true);
    const MAX_PAGES = 200;
    (async () => {
      try {
        // Lista de agentes es estática: cache en memoria salvo refresh manual
        const isRefresh = lastRefreshAgentsRef.current !== refreshTrigger && refreshTrigger > 0;
        lastRefreshAgentsRef.current = refreshTrigger;

        if (!isRefresh) {
          const cached = getCachedPageData<AgentListItem[]>("agentes:list", "", "");
          if (cached) {
            setAgentsList(cached);
            setLoadingAgents(false);
            return;
          }
        }

        let url: string | null = "/api/agents";
        const acc: AgentListItem[] = [];
        let pageCount = 0;
        while (url && pageCount < MAX_PAGES) {
          pageCount++;
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) throw new Error(`Error ${res.status}`);
          const page = (await res.json()) as AgentsListPage;
          if (cancelled) return;
          if (page.items?.length) acc.push(...page.items);
          url =
            page.nextPage != null && page.nextPage !== ""
              ? `/api/agents?nextPage=${encodeURIComponent(page.nextPage)}`
              : null;
        }
        if (!cancelled) {
          setCachedPageData("agentes:list", "", "", undefined, acc);
          setAgentsList(acc);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Error al cargar lista de agentes"
          );
          setAgentsList([]);
        }
      } finally {
        if (!cancelled) setLoadingAgents(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [refreshTrigger]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedFilter(appliedFilter), 400);
    return () => clearTimeout(t);
  }, [appliedFilter]);

  useEffect(() => {
    if (!debouncedFilter?.from || !debouncedFilter?.to) {
      setRawItems([]);
      setLoadingMetrics(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setError(null);
    setLoadingMetrics(true);

    const MAX_PAGES = 200;

    const fetchAllPages = async (
      status: string
    ): Promise<AgentMetricsItem[]> => {
      const params = new URLSearchParams({
        from: debouncedFilter.from,
        to: debouncedFilter.to,
        "session-status": status,
      });
      let url: string | null = `/api/agent-metrics?${params.toString()}`;
      const acc: AgentMetricsItem[] = [];
      let pageCount = 0;
      while (url && pageCount < MAX_PAGES) {
        pageCount++;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const page = (await res.json()) as AgentMetricsPage;
        if (cancelled) return acc;
        if (page.items?.length) acc.push(...page.items);
        url = page.nextPage
          ? `/api/agent-metrics?nextPage=${encodeURIComponent(page.nextPage)}`
          : null;
      }
      return acc;
    };

    (async () => {
      try {
        const isRefresh = lastRefreshMetricsRef.current !== refreshTrigger && refreshTrigger > 0;
        lastRefreshMetricsRef.current = refreshTrigger;

        if (!isRefresh) {
          const cached = getCachedPageData<AgentMetricsItem[]>(
            "agentes",
            debouncedFilter.from,
            debouncedFilter.to,
          );
          if (cached) {
            setRawItems(cached);
            setLoadingMetrics(false);
            return;
          }
        }

        const [openItems, closedItems] = await Promise.all([
          fetchAllPages("open"),
          fetchAllPages("closed"),
        ]);
        if (cancelled) return;
        const allItems = [...closedItems, ...openItems];
        setCachedPageData("agentes", debouncedFilter.from, debouncedFilter.to, undefined, allItems);
        setRawItems(allItems);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Error al cargar métricas"
          );
          setRawItems([]);
        }
      } finally {
        if (!cancelled) setLoadingMetrics(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedFilter?.from, debouncedFilter?.to, refreshTrigger]);

  // State changes (agent-performance) for the heatmap. Own loading/error so a
  // failure here never hides the KPIs or the table.
  useEffect(() => {
    if (!debouncedFilter?.from || !debouncedFilter?.to) {
      setPerfItems([]);
      setLoadingPerf(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setPerfError(null);
    setLoadingPerf(true);

    (async () => {
      try {
        const isRefresh = lastRefreshPerfRef.current !== refreshTrigger && refreshTrigger > 0;
        lastRefreshPerfRef.current = refreshTrigger;

        if (!isRefresh) {
          const cached = getCachedPageData<AgentPerformanceItem[]>(
            "agentes:estados",
            debouncedFilter.from,
            debouncedFilter.to,
          );
          if (cached) {
            setPerfItems(cached);
            setLoadingPerf(false);
            return;
          }
        }

        const params = new URLSearchParams({
          from: debouncedFilter.from,
          to: debouncedFilter.to,
        });
        const res = await fetch(`/api/agent-performance?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const page = (await res.json()) as { items?: AgentPerformanceItem[] };
        if (cancelled) return;
        const items = page.items ?? [];
        setCachedPageData("agentes:estados", debouncedFilter.from, debouncedFilter.to, undefined, items);
        setPerfItems(items);
      } catch (err) {
        if (!cancelled) {
          setPerfError(err instanceof Error ? err.message : "Error al cargar cambios de estado");
          setPerfItems([]);
        }
      } finally {
        if (!cancelled) setLoadingPerf(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedFilter?.from, debouncedFilter?.to, refreshTrigger]);

  const statePeriods = useMemo(
    () =>
      buildAgentPeriods(
        perfItems.filter((item) => {
          const name = item.agentName?.trim() ?? "";
          if (EXCLUDED_AGENT_NAMES.has(name)) return false;
          if (item.agentEmail?.toLowerCase().endsWith(EXCLUDED_AGENT_EMAIL_DOMAIN)) return false;
          return additionalFilters.agent === "all" || name === additionalFilters.agent;
        }),
      ),
    [perfItems, additionalFilters.agent],
  );
  const statusHeatmapCells = useMemo(() => buildStatusChangeHeatmap(statePeriods), [statePeriods]);
  const agentStateSummaries = useMemo(() => summarizeAgentPeriods(statePeriods), [statePeriods]);

  const currentStatusByEmail = useMemo(
    () =>
      new Map(
        agentsList
          .filter((a) => a.email && a.status)
          .map((a) => [a.email!.toLowerCase(), a.status!]),
      ),
    [agentsList],
  );

  const filterOptions = useMemo(
    () => buildAdditionalFilterOptions([], rawItems),
    [rawItems],
  );

  const filteredRawItems = useMemo(() => {
    // TODO: re-enable test filtering once all chats are confirmed to load
    // const testChatIds = buildTestTypificationChatIds(rawItems);
    return rawItems.filter((item) => {
      // if (item.chatId && testChatIds.has(item.chatId)) return false;
      if (
        additionalFilters.agent !== "all" &&
        (item.agentName?.trim() ?? "") !== additionalFilters.agent
      ) {
        return false;
      }
      if (
        additionalFilters.typification !== "all" &&
        normalizeTypification(item.typification?.trim() ?? "") !==
          additionalFilters.typification
      ) {
        return false;
      }
      return true;
    });
  }, [rawItems, additionalFilters]);

  const metricsByAgentId = useMemo(() => {
    const summaries = aggregateByAgent(filteredRawItems);
    return new Map(summaries.map((s) => [s.agentId, s]));
  }, [filteredRawItems]);

  const avgFirstResponseMs = useMemo(() => {
    let sumMs = 0;
    let count = 0;
    for (const item of filteredRawItems) {
      if (EXCLUDED_AGENT_NAMES.has((item.agentName ?? "").trim())) continue;
      const n = Number(String(item.fromOpAssignedToOpFirstResponse ?? "").replace(/[^0-9.-]/g, ""));
      const ms = Number.isFinite(n) ? n * 1000 : 0;
      if (ms > 0) {
        sumMs += ms;
        count += 1;
      }
    }
    return count > 0 ? sumMs / count : 0;
  }, [filteredRawItems]);

  const agents = useMemo(() => {
    return agentsList
      .filter((agent) => !EXCLUDED_AGENT_NAMES.has((agent.name ?? "").trim()))
      .map((agent) => {
        const fromMetrics = metricsByAgentId.get(agent.id);
        const base = fromMetrics ?? emptySummaryFromAgent(agent);
        return { ...base, isOnline: agent.isOnline, status: agent.status };
      });
  }, [agentsList, metricsByAgentId]);

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-pretty">Agentes</h1>
        <p className="text-sm text-muted-foreground">
          Rendimiento y métricas de tus agentes.
        </p>
      </div>

      <DateFilterBar
        appliedFilter={appliedFilter}
        onFilterChange={setAppliedFilter}
        defaultPreset="yesterday"
        additionalFilters={additionalFilters}
        onAdditionalFiltersChange={setAdditionalFilters}
        additionalFilterOptions={filterOptions}
      />

      {loadingAgents || loadingMetrics ? (
        <div className="flex items-center justify-center gap-2 rounded-md border py-12 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
          <span>
            {loadingAgents && loadingMetrics
              ? "Cargando agentes y métricas…"
              : loadingAgents
                ? "Cargando agentes…"
                : "Cargando métricas…"}
          </span>
        </div>
      ) : error ? (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          <AgentKpiCards agents={agents} avgFirstResponseMsOverride={avgFirstResponseMs} />
          <AgentStatusByAgent
            summaries={agentStateSummaries}
            currentStatusByEmail={currentStatusByEmail}
            loading={loadingPerf}
            error={perfError}
          />
          <AgentStatusHeatmap
            cells={statusHeatmapCells}
            currentStatusByEmail={currentStatusByEmail}
            loading={loadingPerf}
            error={perfError}
          />
          <AgentsTable agents={agents} />
        </>
      )}
    </div>
  );
}
