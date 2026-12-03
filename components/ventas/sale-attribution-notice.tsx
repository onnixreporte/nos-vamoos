import { AlertTriangle } from "lucide-react";
import type { SaleAttributionSummary } from "@/lib/sale-attribution";

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-PY", {
    timeZone: "America/Asuncion",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Aviso cuando hay ventas del rango que no se cuentan:
 * - sin fecha determinable: anterior a la ventana de 31 días de
 *   /chats/variables y el historial de sesiones no alcanza para ubicarla, o
 * - error al consultar la fecha.
 * Si no falta ninguna venta, no se muestra nada: el dato está completo.
 */
export function SaleAttributionNotice({
  summary,
}: {
  summary: SaleAttributionSummary | null;
}) {
  if (!summary) return null;
  const { unverifiable, errors, windowFrom } = summary;
  if (unverifiable === 0 && errors === 0) return null;

  return (
    <div className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="space-y-1">
        {unverifiable > 0 && (
          <p>
            <strong>Dato no verificable:</strong> {unverifiable}{" "}
            {unverifiable === 1
              ? "chat con venta no tiene una fecha de carga determinable y no se cuenta"
              : "chats con venta no tienen una fecha de carga determinable y no se cuentan"}
            . Botmaker informa la fecha exacta solo desde el{" "}
            {fmtDateTime(windowFrom)} (últimos 31 días) y el historial de
            sesiones no alcanza para ubicar {unverifiable === 1 ? "esa venta" : "esas ventas"}.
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
