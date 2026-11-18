import { AlertTriangle } from "lucide-react";
import type { SaleAttributionSummary } from "@/lib/sale-attribution";

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-PY", {
    timeZone: "America/Asuncion",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/**
 * Aviso cuando las ventas del rango no se pueden verificar del todo:
 * Botmaker solo informa la fecha de carga de monto_venta de los últimos 31 días.
 */
export function SaleAttributionNotice({
  summary,
}: {
  summary: SaleAttributionSummary | null;
}) {
  if (!summary) return null;
  const { rangeBeforeWindow, unverifiable, errors, windowFrom } = summary;
  if (!rangeBeforeWindow && errors === 0) return null;

  return (
    <div className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="space-y-1">
        {rangeBeforeWindow && (
          <p>
            <strong>Dato no verificable:</strong> Botmaker solo informa la fecha
            de carga de ventas desde el {fmtDate(windowFrom)} (últimos 31 días).
            Las ventas de este rango cargadas antes de esa fecha no se pueden
            atribuir y no se cuentan
            {unverifiable > 0
              ? ` (${unverifiable} ${unverifiable === 1 ? "chat con venta" : "chats con venta"} sin fecha verificable).`
              : "."}
          </p>
        )}
        {errors > 0 && (
          <p>
            No se pudo verificar la fecha de {errors}{" "}
            {errors === 1 ? "venta" : "ventas"} (error al consultar Botmaker);
            no se cuentan. Probá refrescar.
          </p>
        )}
      </div>
    </div>
  );
}
