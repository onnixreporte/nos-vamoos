# Fecha de ventas anteriores a la ventana de 31 días

## Por qué

Las ventas se atribuyen al período según la fecha de carga de `monto_venta`
(`GET /chats/variables`). Botmaker rechaza consultas con `from` de más de 31
días atrás (`'from' cannot be older than 31 days`, verificado 2026-12-02), así
que a medida que pasan los días las ventas de meses cerrados quedaban "no
verificables" y dejaban de contarse (noviembre iba a quedar en 0 hacia fin de
diciembre).

## Objetivo / no objetivos

- Contar correctamente ventas de cualquier mes pasado, sin base de datos.
- No cambiar el cálculo para rangos dentro de los últimos 31 días ni el reporte
  diario.
- No inventar fechas: si no hay evidencia, la venta sigue como no verificable
  con aviso.

## Hallazgos (pruebas contra Botmaker)

- `/sessions` con `include-events`: no hay eventos `set-variable` cuando un
  agente carga `monto_venta` (solo `agent-action` sin detalle). Descartado.
- `/sessions` con `include-variables` + `long-term-search`: cada sesión trae el
  estado final (acumulado) de las variables y no tiene límite de antigüedad. La
  primera sesión con `monto_venta` coincidió con la fecha real en los 4 casos
  de noviembre contrastados (diferencia de 0 min a ~1 h).

## Enfoques considerados

1. **Híbrido (elegido):** `/chats/variables` para lo que está en la ventana
   (fecha exacta, barato) y `/sessions` con variables solo para ventas sin
   fecha en la ventana cuando el rango empieza antes de ella. Paga consumo de
   BI solo al mirar meses de hace más de 31 días.
2. Solo `/sessions`: más simple pero suma consumo de BI en cada carga.
3. Persistir fechas en una base (Upstash/Postgres): innecesario una vez que
   Botmaker expone el historial.

## Diseño

- `deriveSaleDatesFromSessions` (puro, `lib/sale-attribution.ts`): primera
  sesión con monto > 0 precedida por una sin monto → fecha estimada = inicio de
  esa sesión. Primera sesión observada ya con monto: antes del rango → fuera;
  dentro del rango y chat creado en el período observado → estimada; si no →
  no verificable. Sesiones sin monto → fuera. Sin sesiones → no verificable.
- `lib/sale-history-server.ts`: consulta sesiones de `[from − 30 días,
  min(to, inicio de ventana redondeado al día)]`, caché en memoria 6 h por
  período (datos de hace > 31 días no cambian).
- `POST /api/sale-dates/history` y segunda fase en `attributeSalesToRange`.
- Aviso: solo aparece si alguna venta del rango queda sin fecha o hubo error.

## Decisiones tomadas por el implementador

- La venta cuenta en el período en que `monto_venta` apareció por primera vez;
  correcciones posteriores del monto no la mueven de mes.
- Lookback de 30 días para ver el estado previo del chat.
- Precisión: sesión, no minuto. Solo afecta si una sesión cruza el cambio de
  mes.
