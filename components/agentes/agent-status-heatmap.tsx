"use client";

import { useMemo } from "react";
import { Info, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getIntensityColor } from "@/components/charts/contact-schedule-heatmap";
import { getDayLabel } from "@/lib/dashboard-aggregation";
import { toPYTime } from "@/lib/date-filters";
import type { StatusChangeCell } from "@/lib/agent-status-heatmap";

/** Rows Monday → Sunday (dayOfWeek 0 = Sunday). */
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0];
/** Columns 1 → 24: column h covers h:00-h:59; 24 is the midnight hour (00:00-00:59). */
const HOUR_COLUMNS = Array.from({ length: 24 }, (_, i) => i + 1);
const MAX_AGENTS_IN_TOOLTIP = 10;

const pad = (n: number) => String(n).padStart(2, "0");

// getIntensityColor paints empty cells with "hsl(var(--muted))", which is invalid
// because --muted is already an hsl() color, so they render transparent.
function cellColor(count: number, max: number): string {
  return count === 0 ? "var(--muted)" : getIntensityColor(count, max);
}

function formatChangeTime(iso: string): string {
  const d = toPYTime(new Date(iso));
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

interface AgentStatusHeatmapProps {
  cells: StatusChangeCell[];
  /** Current platform status from GET /agents, keyed by lowercase email. */
  currentStatusByEmail: Map<string, string>;
  loading: boolean;
  error: string | null;
}

export function AgentStatusHeatmap({
  cells,
  currentStatusByEmail,
  loading,
  error,
}: AgentStatusHeatmapProps) {
  const { byKey, maxCount, total } = useMemo(
    () => ({
      byKey: new Map(cells.map((c) => [`${c.dayOfWeek}-${c.hour}`, c])),
      maxCount: Math.max(1, ...cells.map((c) => c.count)),
      total: cells.reduce((sum, c) => sum + c.count, 0),
    }),
    [cells],
  );

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-1.5">
          Cambios de estado por hora
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="size-3.5 text-muted-foreground cursor-help" />
            </TooltipTrigger>
            <TooltipContent>
              <p className="max-w-xs">
                Cantidad de veces que las asesoras cambiaron de estado, por día de la
                semana y hora del cambio. Pasá el mouse sobre una celda para ver quién
                cambió, a qué hora exacta y su estado.
              </p>
            </TooltipContent>
          </Tooltip>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Días vs. horas del día · Total: {total} cambios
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
        ) : (
          <div>
            <div className="mb-1 flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="w-8 shrink-0" />
              <div className="flex flex-1 gap-0.5">
                {HOUR_COLUMNS.map((col) => (
                  <span key={col} className="min-w-0 flex-1 text-center">
                    {col}
                  </span>
                ))}
              </div>
            </div>
            <div className="space-y-0.5">
              {WEEK_DAYS.map((dayOfWeek) => (
                <div key={dayOfWeek} className="flex items-center gap-1">
                  <span className="w-8 shrink-0 text-right text-[10px] text-muted-foreground">
                    {getDayLabel(dayOfWeek)}
                  </span>
                  <div className="flex flex-1 gap-0.5">
                    {HOUR_COLUMNS.map((col) => {
                      const hour = col % 24;
                      const cell = byKey.get(`${dayOfWeek}-${hour}`);
                      const count = cell?.count ?? 0;
                      const range = `${pad(hour)}:00–${pad(hour)}:59`;
                      return (
                        <Tooltip key={col}>
                          <TooltipTrigger asChild>
                            <div
                              className="min-w-0 flex-1 aspect-square rounded-sm transition-colors hover:ring-2 hover:ring-ring"
                              style={{ backgroundColor: cellColor(count, maxCount) }}
                              aria-label={`${getDayLabel(dayOfWeek)} ${range}: ${count} cambios de estado`}
                            />
                          </TooltipTrigger>
                          <TooltipContent className="max-w-sm">
                            <p className="font-semibold">
                              {getDayLabel(dayOfWeek)} · {range}
                            </p>
                            {cell ? (
                              <>
                                <p className="mb-1">
                                  {count} {count === 1 ? "cambio" : "cambios"} de estado
                                </p>
                                <ul className="space-y-1">
                                  {cell.agents.slice(0, MAX_AGENTS_IN_TOOLTIP).map((a) => (
                                    <li key={a.agentEmail || a.agentName}>
                                      <span className="font-medium">{a.agentName}</span>
                                      <br />
                                      Último cambio: {formatChangeTime(a.lastAt)} → {a.lastState || "—"}
                                      {a.changes > 1 ? ` (${a.changes} cambios)` : ""}
                                      <br />
                                      Estado actual:{" "}
                                      {currentStatusByEmail.get(a.agentEmail.toLowerCase()) ?? "—"}
                                    </li>
                                  ))}
                                </ul>
                                {cell.agents.length > MAX_AGENTS_IN_TOOLTIP && (
                                  <p className="mt-1">
                                    y {cell.agents.length - MAX_AGENTS_IN_TOOLTIP} asesoras más
                                  </p>
                                )}
                              </>
                            ) : (
                              <p>Sin cambios de estado</p>
                            )}
                          </TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-end gap-2 text-[10px] text-muted-foreground">
              <span>Menos</span>
              <div className="flex gap-0.5">
                {[0, 0.25, 0.5, 0.75, 1].map((i) => (
                  <div
                    key={i}
                    className="h-3 w-4 rounded-sm"
                    style={{ backgroundColor: cellColor(i * maxCount, maxCount) }}
                  />
                ))}
              </div>
              <span>Más</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
