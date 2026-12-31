/*
 * IMPECCABLE DIRECTION CONTRACT
 * THESIS: Alertas deja de repetir el mismo producto en dos tarjetas separadas
 *   ("bajo stock" y "recomendaciones de compra") y se vuelve un solo tablero
 *   ordenado por urgencia — un vistazo, de lo más grave a lo más leve.
 * OWN-WORLD: se hereda el sistema "Ledger digital" sin cambios — navy
 *   #122a47, cards blancas, badges por tono, list-card/rank-item ya usados
 *   en Dashboard. Ningún componente, paleta ni tipografía nueva.
 * STORY: el dueño abre Alertas antes de llamar al proveedor y en un solo
 *   vistazo, sin cruzar dos tarjetas, sabe qué está mal y cuánto comprar de
 *   cada producto, del más urgente al menos urgente.
 * FIRST VIEWPORT: una sola card a lo ancho, "Alertas de reposición", con una
 *   lista ordenada por déficit real (stock vs. mínimo configurado, o vs.
 *   punto de reorden calculado por demanda); cada fila trae el producto, por
 *   qué se marcó, y cuánto comprar si aplica.
 * FORM: dirección elegida por el usuario entre las 3 propias + 1 reto
 *   externo de la tirada de concept-seed (el reto "tablero de salidas
 *   ranked-by-time" le ganó en claridad a mis 7 candidatos propios — solo se
 *   tomó su disciplina estructural, lista única, nunca su vestuario visual
 *   de tablero físico), seed key alertasredesign1.
 * FINISH: unreviewed and undocumented is unfinished; this build ends with
 *   the finish review, the verdict, DESIGN.md, and every shipping raster
 *   carrying its provenance.
 */
import React, { useState, useMemo } from 'react';
import { inventarioApi, reordenApi, pymesApi } from '../api';
import { useAsync } from '../hooks/useAsync';
import { partesCantidad, textoStock } from '../constants/unidades';
import { Spinner, ErrorBox, PageHeader, Badge, EmptyState } from '../components/ui';

export default function Alertas() {
  const [filtroPymeId, setFiltroPymeId] = useState('');

  const pymes = useAsync(() => pymesApi.list());

  const bajoStock = useAsync(
    () => inventarioApi.list({ alertas: 'true', ...(filtroPymeId ? { pymeId: filtroPymeId } : {}) }),
    [filtroPymeId]
  );

  const reorden = useAsync(
    () => reordenApi.list(filtroPymeId ? { pymeId: filtroPymeId } : {}),
    [filtroPymeId]
  );

  // El stock bajo llega enseguida; las cantidades a pedir dependen del motor de
  // predicción y pueden tardar: se muestran cuando estén, sin frenar lo demás.
  const loading = bajoStock.loading;
  const calculando = reorden.loading;
  const error = bajoStock.error || reorden.error;

  // Un mismo producto suele aparecer en las dos fuentes (bajo el mínimo
  // configurado a mano, y/o bajo el punto de reorden que calcula la demanda
  // estimada) — se combinan en una sola fila por producto, y se ordena por
  // el déficit más profundo de las dos señales, la peor primero.
  const alertas = useMemo(() => {
    const porProducto = new Map();

    for (const inv of bajoStock.data?.inventarios || []) {
      porProducto.set(inv.producto.id, {
        id: inv.producto.id,
        nombre: inv.producto.nombre,
        granel: inv.producto.granel,
        unidadVenta: inv.producto.unidadVenta,
        stockActual: inv.stockActual,
        bajoMinimo: true,
        stockMinimo: inv.stockMinimo,
        deficit: inv.stockMinimo > 0 ? (inv.stockMinimo - inv.stockActual) / inv.stockMinimo : 1,
      });
    }

    for (const r of (calculando ? null : reorden.data?.reorden) || []) {
      if (!r.comprar) continue;
      const existente = porProducto.get(r.producto.id) || {
        id: r.producto.id,
        nombre: r.producto.nombre,
        granel: r.producto.granel,
        unidadVenta: r.producto.unidadVenta,
        stockActual: r.stockActual,
        bajoMinimo: false,
        deficit: 0,
      };
      existente.comprar = true;
      existente.cantidad = r.cantidad;
      existente.puntoReorden = r.puntoReorden;
      existente.leadTimeDias = r.leadTimeDias;
      const deficitReorden = r.puntoReorden > 0 ? (r.puntoReorden - r.stockActual) / r.puntoReorden : 1;
      existente.deficit = Math.max(existente.deficit, deficitReorden);
      porProducto.set(r.producto.id, existente);
    }

    return Array.from(porProducto.values()).sort((a, b) => b.deficit - a.deficit);
  }, [bajoStock.data, reorden.data, calculando]);

  // Compartido entre el spotlight (solo la #1) y cada fila de la lista
  // completa — la misma regla de "cuándo mostrar cifra vs. pedir que la
  // defina a mano" no puede bifurcarse entre los dos lugares donde se pinta.
  const evaluarAlerta = (a) => {
    const critico = a.stockActual === 0;
    const mostrarCifra = a.comprar && a.cantidad > 0;
    const sinCifraCalculable = !calculando && !mostrarCifra && (a.bajoMinimo || a.comprar);
    const pedir = mostrarCifra ? partesCantidad(a.cantidad, a) : null;
    return { critico, mostrarCifra, sinCifraCalculable, pedir };
  };

  const peor = alertas[0];
  const peorEval = peor ? evaluarAlerta(peor) : null;

  return (
    <div data-impeccable-seed="alertasredesign1">
      <PageHeader
        title="Alertas"
        subtitle="Qué reponer, ordenado del más urgente al menos urgente."
        actions={
          (pymes.data?.pymes?.length ?? 0) > 0 && (
            <select value={filtroPymeId} onChange={(e) => setFiltroPymeId(e.target.value)}>
              <option value="">Todas mis PYMES</option>
              {pymes.data?.pymes?.map((p) => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
          )
        }
      />

      {error && <ErrorBox error={error} />}

      {!loading && peor && (
        <div className="alerta-spotlight">
          <span className="alerta-spotlight-label">
            Prioridad #1{peorEval.critico && <span className="alerta-spotlight-agotado">Agotado</span>}
          </span>
          <div className="alerta-spotlight-body">
            <strong className="alerta-spotlight-nombre">{peor.nombre}</strong>
            <span className="alerta-spotlight-detalle">
              Actual {textoStock(peor.stockActual, peor)}
              {peor.bajoMinimo && ` · Mínimo ${textoStock(peor.stockMinimo, peor)}`}
              {peor.comprar && ` · Punto de reorden ${textoStock(peor.puntoReorden, peor)} · Lead time ${peor.leadTimeDias} días`}
            </span>
          </div>
          {peorEval.mostrarCifra ? (
            <div className="alerta-spotlight-cifra">
              <strong>{peorEval.pedir.valor}</strong>
              <span>{peorEval.pedir.unidad} a pedir ya</span>
            </div>
          ) : peorEval.sinCifraCalculable ? (
            <span className="alerta-spotlight-fallback">Sin historial · definí la cantidad</span>
          ) : null}
        </div>
      )}

      <div className="card card--static">
        <div className="card-title">Alertas de reposición</div>
        <p className="muted" style={{ marginTop: -4, marginBottom: 12 }}>
          Combina el stock mínimo configurado con la demanda estimada (30
          días) y el tiempo de entrega del proveedor.
        </p>
        {!loading && calculando && alertas.length > 0 && (
          <p className="muted" role="status">Calculando cuánto conviene pedir de cada producto…</p>
        )}
        {loading ? (
          <Spinner label="Cargando alertas..." />
        ) : alertas.length === 0 && calculando ? (
          <Spinner label="Calculando qué conviene comprar..." />
        ) : alertas.length === 0 ? (
          <EmptyState
            title="Todo en orden"
            message="Ningún producto necesita atención por ahora."
          />
        ) : (
          <ul className="list-card list-card--static">
            {alertas.map((a, i) => {
              // Agotado (0 unidades) es la única línea que no admite matiz —
              // se lo gana el mismo tratamiento que ya usa el sistema para
              // "esto necesita tu atención ya" (notif-entry.unread), no un
              // color nuevo.
              const { critico, mostrarCifra, sinCifraCalculable, pedir } = evaluarAlerta(a);
              return (
                <li
                  className={`rank-item alerta-row animate-slide-in-right${critico ? ' alerta-critica' : ''}`}
                  key={a.id}
                  style={{ animationDelay: `${Math.min(i, 7) * 40}ms` }}
                >
                  <div className="rank-info">
                    <strong>{a.nombre}</strong>
                    <small>
                      Actual {textoStock(a.stockActual, a)}
                      {a.bajoMinimo && ` · Mínimo ${textoStock(a.stockMinimo, a)}`}
                      {a.comprar && ` · Punto de reorden ${textoStock(a.puntoReorden, a)} · Lead time ${a.leadTimeDias} días`}
                    </small>
                  </div>
                  <div className="alerta-row-meta">
                    {a.bajoMinimo && <Badge tone="danger">Bajo stock</Badge>}
                    {mostrarCifra && (
                      <div className="alerta-comprar-cifra">
                        <strong>{pedir.valor}</strong>
                        <span>{pedir.unidad} a pedir</span>
                      </div>
                    )}
                    {sinCifraCalculable && (
                      <span className="alerta-comprar-fallback">Sin historial · definí la cantidad</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
