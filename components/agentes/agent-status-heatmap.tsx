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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getIntensityColor } from "@/components/charts/contact-schedule-heatmap";
import { getDayLabel } from "@/lib/dashboard-aggregation";
import { toPYTime } from "@/lib/date-filters";
import type { StatePeriod, StatusChangeCell } from "@/lib/agent-status-heatmap";

/** Rows Monday → Sunday (dayOfWeek 0 = Sunday). */
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0];
/** Columns 1 → 24: column h covers h:00-h:59; 24 is the midnight hour (00:00-00:59). */
const HOUR_COLUMNS = Array.from({ length: 24 }, (_, i) => i + 1);

const STATE_STYLES: Record<string, { label: string; dot: string }> = {
  online: { label: "En línea", dot: "bg-emerald-500" },
  busy: { label: "Ocupada", dot: "bg-amber-500" },
  lunch: { label: "Almuerzo", dot: "bg-sky-500" },
  break: { label: "Descanso", dot: "bg-sky-500" },
  coach: { label: "Coaching", dot: "bg-violet-500" },
};
export const DISCONNECTED = { label: "Desconectada", dot: "bg-muted-foreground/40" };

const pad = (n: number) => String(n).padStart(2, "0");

export function stateStyle(state: string) {
  return STATE_STYLES[state.toLowerCase()] ?? { label: state || "—", dot: "bg-muted-foreground" };
}

// getIntensityColor paints empty cells with "hsl(var(--muted))", which is invalid
// because --muted is already an hsl() color, so they render transparent.
export function cellColor(count: number, max: number): string {
  return count === 0 ? "var(--muted)" : getIntensityColor(count, max);
}

/** HH:mm:ss in Paraguay. */
export function formatClock(iso: string): string {
  const d = toPYTime(new Date(iso));
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** dd/MM HH:mm:ss in Paraguay. */
export function formatTime(iso: string): string {
  const d = toPYTime(new Date(iso));
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${formatClock(iso)}`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const agentKey = (p: StatePeriod) => p.agentEmail || p.agentName;

export function StateLabel({ label, dot }: { label: string; dot: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-2 shrink-0 rounded-full ${dot}`} />
      {label}
    </span>
  );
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
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const { byKey, maxCount, total } = useMemo(
    () => ({
      byKey: new Map(cells.map((c) => [`${c.dayOfWeek}-${c.hour}`, c])),
      maxCount: Math.max(1, ...cells.map((c) => c.count)),
      total: cells.reduce((sum, c) => sum + c.count, 0),
    }),
    [cells],
  );

  const selected = selectedKey ? byKey.get(selectedKey) : undefined;
  const selectedByAgent = useMemo(() => {
    const groups = new Map<string, StatePeriod[]>();
    for (const p of selected?.periods ?? []) {
      groups.set(agentKey(p), [...(groups.get(agentKey(p)) ?? []), p]);
    }
    return [...groups.values()];
  }, [selected]);

  const hourRange = (hour: number) => `${pad(hour)}:00–${pad(hour)}:59`;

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
                semana y hora del cambio. Hacé clic en una celda para ver el detalle de
                cada asesora: estados, horarios y desconexiones.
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
                      const key = `${dayOfWeek}-${hour}`;
                      const cell = byKey.get(key);
                      const count = cell?.count ?? 0;
                      const agents = new Set(cell?.periods.map(agentKey)).size;
                      return (
                        <Tooltip key={col}>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              onClick={cell ? () => setSelectedKey(key) : undefined}
                              aria-disabled={!cell}
                              className="min-w-0 flex-1 aspect-square rounded-sm transition-colors hover:ring-2 hover:ring-ring aria-[disabled=false]:cursor-pointer"
                              style={{ backgroundColor: cellColor(count, maxCount) }}
                              aria-label={`${getDayLabel(dayOfWeek)} ${hourRange(hour)}: ${count} cambios de estado`}
                            />
                          </TooltipTrigger>
                          <TooltipContent>
                            <p className="font-semibold">
                              {getDayLabel(dayOfWeek)} · {hourRange(hour)}
                            </p>
                            {cell ? (
                              <>
                                <p>
                                  {count} {count === 1 ? "cambio" : "cambios"} de estado ·{" "}
                                  {agents} {agents === 1 ? "asesora" : "asesoras"}
                                </p>
                                <p className="opacity-70">Clic para ver el detalle</p>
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

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelectedKey(null)}>
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {getDayLabel(selected.dayOfWeek)} · {hourRange(selected.hour)}
                </SheetTitle>
                <SheetDescription>
                  {selected.count} {selected.count === 1 ? "cambio" : "cambios"} de estado de{" "}
                  {selectedByAgent.length}{" "}
                  {selectedByAgent.length === 1 ? "asesora" : "asesoras"}. Cada fila es un
                  periodo: desde que entró en ese estado hasta que cambió o se desconectó.
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
                {selectedByAgent.map((periods) => {
                  const { agentName, agentEmail } = periods[0];
                  const current = currentStatusByEmail.get(agentEmail.toLowerCase());
                  return (
                    <section key={agentKey(periods[0])}>
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-medium">{agentName}</h3>
                        <span className="text-muted-foreground">
                          Estado actual: {current ? stateStyle(current).label : "—"}
                        </span>
                      </div>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Estado</TableHead>
                            <TableHead>Desde</TableHead>
                            <TableHead>Hasta</TableHead>
                            <TableHead className="text-right">Duración</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {periods.map((p) => [
                            <TableRow key={p.start}>
                              <TableCell>
                                <StateLabel {...stateStyle(p.state)} />
                              </TableCell>
                              <TableCell>{formatTime(p.start)}</TableCell>
                              <TableCell>{p.end ? formatTime(p.end) : "En curso"}</TableCell>
                              <TableCell className="text-right">
                                {p.end ? formatDuration(Date.parse(p.end) - Date.parse(p.start)) : "—"}
                              </TableCell>
                            </TableRow>,
                            p.end && p.disconnectedUntil && (
                              <TableRow
                                key={`${p.start}-off`}
                                className="bg-muted/40 text-muted-foreground"
                              >
                                <TableCell>
                                  <StateLabel {...DISCONNECTED} />
                                </TableCell>
                                <TableCell>{formatTime(p.end)}</TableCell>
                                <TableCell>{formatTime(p.disconnectedUntil)}</TableCell>
                                <TableCell className="text-right">
                                  {formatDuration(Date.parse(p.disconnectedUntil) - Date.parse(p.end))}
                                </TableCell>
                              </TableRow>
                            ),
                          ])}
                        </TableBody>
                      </Table>
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
