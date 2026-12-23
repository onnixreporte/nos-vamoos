"use client";

import { useMemo, useState } from "react";
import { Info, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DISCONNECTED,
  StateLabel,
  cellColor,
  formatClock,
  formatDuration,
  formatTime,
  stateStyle,
} from "@/components/agentes/agent-status-heatmap";
import {
  disconnectedSameDay,
  localDayKey,
  type AgentStateSummary,
} from "@/lib/agent-status-heatmap";
import { getDayLabel } from "@/lib/dashboard-aggregation";
import { toPYTime } from "@/lib/date-filters";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
const showDuration = (ms: number) => (ms > 0 ? formatDuration(ms) : "—");

const COLUMNS: {
  label: string;
  value: (a: AgentStateSummary) => number;
  format: (v: number) => string;
}[] = [
  { label: "Cambios de estado", value: (a) => a.changes, format: (v) => (v > 0 ? String(v) : "—") },
  { label: "Desconexiones", value: (a) => a.disconnections, format: (v) => (v > 0 ? String(v) : "—") },
  { label: "En línea", value: (a) => a.timeByState.online ?? 0, format: showDuration },
  { label: "Ocupada", value: (a) => a.timeByState.busy ?? 0, format: showDuration },
  { label: "Almuerzo", value: (a) => a.timeByState.lunch ?? 0, format: showDuration },
  { label: "Desconectada", value: (a) => a.disconnectedMs, format: showDuration },
];

const agentKey = (a: AgentStateSummary) => a.agentEmail || a.agentName;

/** "Mar 22/12" from a yyyy-MM-dd local day key. */
function dayChipLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return `${getDayLabel(new Date(Date.UTC(y, m - 1, d)).getUTCDay())} ${pad(d)}/${pad(m)}`;
}

interface DayRow {
  label: string;
  dot: string;
  start: string;
  end?: string;
  disconnected: boolean;
}

interface AgentStatusByAgentProps {
  summaries: AgentStateSummary[];
  /** Current platform status from GET /agents, keyed by lowercase email. */
  currentStatusByEmail: Map<string, string>;
  loading: boolean;
  error: string | null;
}

export function AgentStatusByAgent({
  summaries,
  currentStatusByEmail,
  loading,
  error,
}: AgentStatusByAgentProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const maxByColumn = useMemo(
    () => COLUMNS.map((c) => Math.max(0, ...summaries.map(c.value))),
    [summaries],
  );

  const selected = summaries.find((a) => agentKey(a) === selectedKey);
  const days = useMemo(
    () => [...new Set(selected?.periods.map((p) => localDayKey(p.start)))],
    [selected],
  );
  const day = selectedDay && days.includes(selectedDay) ? selectedDay : days.at(-1);

  const detail = useMemo(() => {
    if (!selected || !day) return null;
    const firstIndex = selected.periods.findIndex((p) => localDayKey(p.start) === day);
    const previous = firstIndex > 0 ? selected.periods[firstIndex - 1] : undefined;
    const rows: DayRow[] = [];
    for (const p of selected.periods) {
      if (localDayKey(p.start) !== day) continue;
      rows.push({ ...stateStyle(p.state), start: p.start, end: p.end, disconnected: false });
      if (disconnectedSameDay(p)) {
        rows.push({ ...DISCONNECTED, start: p.end!, end: p.disconnectedUntil, disconnected: true });
      }
    }
    const byHour = new Map<number, DayRow[]>();
    for (const row of rows) {
      const hour = toPYTime(new Date(row.start)).getHours();
      byHour.set(hour, [...(byHour.get(hour) ?? []), row]);
    }
    return {
      firstStart: selected.periods[firstIndex]?.start,
      disconnectedSince: previous?.end,
      hours: [...byHour],
    };
  }, [selected, day]);

  const clock = (iso: string) => (localDayKey(iso) === day ? formatClock(iso) : formatTime(iso));
  const open = (key: string) => {
    setSelectedKey(key);
    setSelectedDay(null);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-1.5">
          Mapa de calor por asesora
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="size-3.5 text-muted-foreground cursor-help" />
            </TooltipTrigger>
            <TooltipContent>
              <p className="max-w-xs">
                Cambios de estado: veces que la asesora pasó a otro estado (los cortes
                automáticos de Botmaker cada 60 minutos no cuentan). Desconexiones: huecos
                de más de un minuto dentro del mismo día.
              </p>
            </TooltipContent>
          </Tooltip>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Cada columna se colorea respecto de su máximo · hacé clic en una asesora para ver
          su detalle hora por hora
        </p>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>Cargando cambios de estado…</span>
          </div>
        ) : error ? (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            No se pudieron cargar los cambios de estado ({error}).
          </div>
        ) : summaries.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Sin cambios de estado en el período.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-separate border-spacing-[3px] text-xs">
              <thead>
                <tr>
                  <th className="pb-1 text-left font-normal text-muted-foreground">Asesora</th>
                  {COLUMNS.map((c) => (
                    <th key={c.label} className="pb-1 font-normal text-muted-foreground">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summaries.map((a) => (
                  <tr
                    key={agentKey(a)}
                    className="group cursor-pointer"
                    tabIndex={0}
                    role="button"
                    aria-label={`Ver el detalle de ${a.agentName}`}
                    onClick={() => open(agentKey(a))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        open(agentKey(a));
                      }
                    }}
                  >
                    <td className="whitespace-nowrap pr-3 text-sm font-medium group-hover:text-primary">
                      {a.agentName}
                    </td>
                    {COLUMNS.map((c, i) => {
                      const value = c.value(a);
                      return (
                        <td key={c.label}>
                          <div
                            className="flex h-8 items-center justify-center rounded-sm tabular-nums group-hover:ring-2 group-hover:ring-primary/70"
                            style={{ backgroundColor: cellColor(value, maxByColumn[i]) }}
                          >
                            {c.format(value)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <Sheet open={!!selected} onOpenChange={(isOpen) => !isOpen && setSelectedKey(null)}>
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          {selected && detail && (
            <>
              <SheetHeader>
                <SheetTitle>{selected.agentName}</SheetTitle>
                <SheetDescription>
                  Detalle por día y hora · Estado actual:{" "}
                  {stateStyle(currentStatusByEmail.get(selected.agentEmail.toLowerCase()) ?? "").label}
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto px-4 pb-4">
                <div className="mb-4 grid grid-cols-3 gap-1.5">
                  {[
                    [String(selected.changes), "cambios de estado"],
                    [String(selected.disconnections), "desconexiones"],
                    [showDuration(selected.disconnectedMs), "desconectada"],
                    [showDuration(selected.timeByState.online ?? 0), "en línea"],
                    [showDuration(selected.timeByState.busy ?? 0), "ocupada"],
                    [showDuration(selected.timeByState.lunch ?? 0), "almuerzo"],
                  ].map(([value, label]) => (
                    <div key={label} className="rounded-md border px-2.5 py-1.5">
                      <p className="text-sm font-semibold">{value}</p>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                    </div>
                  ))}
                </div>

                <div className="mb-3 flex flex-wrap gap-1.5">
                  {days.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDay(d)}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs",
                        d === day && "border-primary bg-primary/10 font-medium text-primary",
                      )}
                    >
                      {dayChipLabel(d)}
                    </button>
                  ))}
                </div>

                {detail.disconnectedSince && detail.firstStart && (
                  <p className="mb-1 rounded-md bg-muted px-2.5 py-1.5 text-muted-foreground">
                    Antes de las {formatClock(detail.firstStart)} estaba desconectada desde el{" "}
                    {formatTime(detail.disconnectedSince)}
                  </p>
                )}

                {detail.hours.map(([hour, rows]) => (
                  <div key={hour}>
                    <p className="mt-3 mb-1 border-b pb-1 font-semibold">
                      {pad(hour)}:00–{pad(hour)}:59
                    </p>
                    {rows.map((row) => (
                      <div
                        key={`${row.start}-${row.disconnected}`}
                        className={cn(
                          "grid grid-cols-[1.3fr_0.8fr_1rem_0.8fr_1fr] items-center px-1 py-1.5 tabular-nums",
                          row.disconnected && "rounded-sm bg-muted/60 text-muted-foreground",
                        )}
                      >
                        <StateLabel label={row.label} dot={row.dot} />
                        <span>{clock(row.start)}</span>
                        <span className="text-muted-foreground">→</span>
                        <span>{row.end ? clock(row.end) : "En curso"}</span>
                        <span className="text-right">
                          {row.end ? formatDuration(Date.parse(row.end) - Date.parse(row.start)) : "—"}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
