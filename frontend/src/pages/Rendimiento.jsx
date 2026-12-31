import React, { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { rendimientoApi } from '../api';
import { useAsync } from '../hooks/useAsync';
import { usePymeFilter } from '../context/PymeFilterContext';
import { puede } from '../constants/permisos';
import { textoPiezasYGranel } from '../constants/unidades';
import {
  Spinner, ErrorBox, PageHeader, EmptyState, Modal, Button, Badge, money, date,
} from '../components/ui';

// Nombre legible del método de predicción que guardó el servicio de ML.
const METODOS = {
  promedio_movil_7: 'Promedio de 7 días',
  promedio_movil_28: 'Promedio de 28 días',
  promedio_movil_56: 'Promedio de 56 días',
  suavizado_exponencial: 'Suavizado exponencial',
  intermitente_tsb: 'Venta intermitente (TSB)',
  combinado: 'Combinado',
  store_sales_v2: 'LightGBM Store Sales V2',
  random_forest: 'Random Forest',
  heuristica: 'Promedio simple (historial corto)',
  'demo-estacional': 'Modelo de demostración',
  sin_registro: 'Sin registro de método',
};
const metodoLabel = (m) => {
  const limpio = String(m || '').replace(/^auto_/, '');
  return METODOS[limpio] || METODOS[m] || limpio.replace(/_/g, ' ');
};

const pct = (v) => (v === null || v === undefined ? '—' : `${String(v).replace('.', ',')} %`);
const num = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));

const tonoError = (wape) => {
  if (wape === null || wape === undefined) return 'default';
  if (wape <= 25) return 'success';
  if (wape <= 50) return 'warning';
  return 'danger';
};

// Reporte en Excel: resumen + todos los datos crudos, para que cualquiera
// pueda rehacer los cálculos sin entrar a la base de datos.
function exportarExcel(r) {
  const libro = XLSX.utils.book_new();
  const p = r.pronostico.resumen;
  const inv = r.inventario.resumen;
  const neg = r.negocio.resumen;
  const resumen = [
    ['Reporte de rendimiento de PymesAPP'],
    [],
    ['PYME', r.pyme.nombre],
    ['Período desde', new Date(r.periodo.desde).toLocaleString('es-CO')],
    ['Período hasta', new Date(r.periodo.hasta).toLocaleString('es-CO')],
    ['Días del período', r.periodo.dias],
    ['Inicio del piloto', r.periodo.pilotoInicio ? new Date(r.periodo.pilotoInicio).toLocaleString('es-CO') : 'No iniciado'],
    ['Reporte generado', new Date(r.generado).toLocaleString('es-CO')],
    [],
    ['PRONÓSTICO'],
    ['Predicciones evaluadas', p.evaluadas],
    ['Unidades predichas', p.unidadesPredichas],
    ['Unidades vendidas en esos períodos', p.unidadesReales],
    ['Error WAPE (%)', p.wapePct],
    ['Sesgo (%)', p.sesgoPct],
    [],
    ['INVENTARIO'],
    ['Días-producto con dato de stock', inv.diasProducto],
    ['Días-producto sin existencias', inv.diasSinStock],
    ['% días sin existencias', inv.pctDiasSinStock],
    ['Ventas perdidas estimadas (COP)', inv.ventasPerdidasValor],
    ['Merma (unidades, sin granel)', inv.mermaUnid],
    ['Productos a granel con merma', inv.mermaGranel],
    ['Merma al costo (COP)', inv.mermaCosto],
    [],
    ['NEGOCIO'],
    ['Ingresos (COP)', neg.ingresos],
    ['Costo de lo vendido (COP)', neg.costoVentas],
    ['Gastos (COP)', neg.gastos],
    ['Merma (COP)', neg.merma],
    ['Utilidad (COP)', neg.utilidad],
    [],
    ['USO'],
    ['Ventas registradas', r.uso.ventasRegistradas],
    ['Días con ventas', r.uso.diasConVentas],
    ['Ajustes registrados', r.uso.ajustesRegistrados],
    ['Predicciones generadas', r.uso.prediccionesGeneradas],
    [],
    ['CÓMO SE CALCULA'],
    ['WAPE', 'Suma de |predicho − vendido| / suma de lo vendido, en las predicciones cuyo horizonte ya terminó (hoja Pronóstico).'],
    ['Sesgo', 'Suma de (predicho − vendido) / suma de lo vendido. Positivo = predijo de más.'],
    ['Días sin existencias', 'Días en que el stock al cierre fue 0 o menos (hoja Stock diario).'],
    ['Ventas perdidas estimadas', 'Días sin existencias × venta diaria promedio de los días con stock × precio.'],
    ['Merma', 'Ajustes con motivo vencido, dañado o perdido × costo unitario (hoja Ajustes).'],
    ['Unidades', 'Las hojas Pronóstico e Inventario por producto van en la unidad de venta (pieza, libra, litro…). Ventas, Stock diario y Ajustes, como se guardan: a granel, en g o ml.'],
    ['Utilidad', 'Ingresos − costo de lo vendido − gastos − merma.'],
    [],
    ['AVISOS'],
    ...r.avisos.map((a) => [a]),
  ];
  const hoja = (filas) => XLSX.utils.json_to_sheet(filas.length ? filas : [{ sin_datos: '' }]);
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(resumen), 'Resumen');
  XLSX.utils.book_append_sheet(libro, hoja(r.datos.predicciones), 'Pronóstico');
  XLSX.utils.book_append_sheet(libro, hoja(r.pronostico.porMetodo), 'Por método');
  XLSX.utils.book_append_sheet(libro, hoja(r.inventario.porProducto), 'Inventario por producto');
  XLSX.utils.book_append_sheet(libro, hoja(r.negocio.semanas), 'Semanas');
  XLSX.utils.book_append_sheet(libro, hoja(r.datos.ventas), 'Ventas');
  XLSX.utils.book_append_sheet(libro, hoja(r.datos.stockDiario), 'Stock diario');
  XLSX.utils.book_append_sheet(libro, hoja(r.datos.ajustes), 'Ajustes');
  XLSX.utils.book_append_sheet(libro, hoja(r.datos.gastos), 'Gastos');
  const nombre = r.pyme.nombre.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  XLSX.writeFile(libro, `rendimiento-${nombre}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export default function Rendimiento() {
  const { pymes } = useOutletContext();
  const { pymeSeleccionada: pymeId } = usePymeFilter();
  const pymeActual = pymes.data?.pymes?.find((p) => String(p.id) === String(pymeId));
  const puedePiloto = !!pymeId && puede(pymeActual?.miRoles, 'gestionarPyme');

  const [confirmar, setConfirmar] = useState(false);
  const [iniciando, setIniciando] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [actionError, setActionError] = useState(null);

  const { data, loading, error, run } = useAsync(
    () => (pymeId ? rendimientoApi.get({ pymeId }) : Promise.resolve(null)),
    [pymeId]
  );
  const r = data?.data;
  const conProblemas = (r?.inventario?.porProducto || []).filter((p) => p.diasSinStock > 0 || p.mermaCosto > 0);

  const iniciarPiloto = async () => {
    setIniciando(true);
    setActionError(null);
    try {
      await rendimientoApi.iniciarPiloto(pymeId);
      setConfirmar(false);
      run();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setIniciando(false);
    }
  };

  const exportar = async () => {
    setExportando(true);
    setActionError(null);
    try {
      const res = await rendimientoApi.get({ pymeId, detalle: '1' });
      exportarExcel(res.data);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setExportando(false);
    }
  };

  if (!pymeId) {
    return (
      <div className="animate-fade-in-up">
        <PageHeader title="Rendimiento de la app" subtitle="Qué tan bien predice la app y cómo va el inventario, medido con sus propios datos." />
        <div className="card">
          <EmptyState title="Elige una PYME" message="El rendimiento se mide por PYME: elígela en el selector de la izquierda." />
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="animate-fade-in-up">
        <PageHeader
          title="Rendimiento de la app"
          subtitle="Qué tan bien predice la app y cómo va el inventario, medido con sus propios datos. El reporte trae los datos originales para verificarlo."
          actions={
            <div className="row-actions">
              {puedePiloto && (
                <Button variant="outline" onClick={() => setConfirmar(true)}>
                  {r?.periodo?.pilotoInicio ? 'Reiniciar piloto' : 'Iniciar piloto'}
                </Button>
              )}
              <Button onClick={exportar} loading={exportando} disabled={!r}>Exportar reporte (Excel)</Button>
            </div>
          }
        />

        <ErrorBox error={actionError || error} />
        {loading && !r && <Spinner label="Calculando rendimiento..." />}

        {r && (
          <>
            <div className={`alert ${r.periodo.pilotoInicio ? 'alert-success' : 'alert-info'}`} style={{ marginBottom: 16 }}>
              {r.periodo.pilotoInicio
                ? <>Piloto en curso desde el <strong>{date(r.periodo.pilotoInicio)}</strong> · {r.periodo.dias} {r.periodo.dias === 1 ? 'día medido' : 'días medidos'} · {r.uso.ventasRegistradas} {r.uso.ventasRegistradas === 1 ? 'venta registrada' : 'ventas registradas'}.</>
                : <>El piloto no ha empezado. Al iniciarlo, la app guarda el stock de hoy y desde ahí mide todo; lo anterior (datos de ejemplo o pruebas) queda fuera.</>}
            </div>

            {r.avisos.filter((a) => !a.startsWith('El piloto no se ha iniciado')).map((a) => (
              <div key={a} className="alert alert-info" style={{ marginBottom: 12 }}>{a}</div>
            ))}

            <section className="conta-kpis" aria-label="Indicadores de rendimiento">
              <div className="conta-kpi">
                <span className="conta-kpi-label">Error del pronóstico (WAPE)</span>
                <span className="conta-kpi-value">{pct(r.pronostico.resumen.wapePct)}</span>
                <span className="conta-kpi-hint">
                  {r.pronostico.resumen.evaluadas} predicciones evaluadas · sesgo {pct(r.pronostico.resumen.sesgoPct)}
                </span>
              </div>
              <div className="conta-kpi">
                <span className="conta-kpi-label">Días sin existencias</span>
                <span className="conta-kpi-value">{pct(r.inventario.resumen.pctDiasSinStock)}</span>
                <span className="conta-kpi-hint">
                  {r.inventario.resumen.diasSinStock} de {r.inventario.resumen.diasProducto} días-producto
                </span>
              </div>
              <div className="conta-kpi">
                <span className="conta-kpi-label">Merma (vencido, dañado, perdido)</span>
                <span className="conta-kpi-value conta-egreso">{money(r.inventario.resumen.mermaCosto)}</span>
                <span className="conta-kpi-hint">{textoPiezasYGranel(r.inventario.resumen.mermaUnid, r.inventario.resumen.mermaGranel)}, al costo</span>
              </div>
              <div className="conta-kpi">
                <span className="conta-kpi-label">Ventas perdidas estimadas</span>
                <span className="conta-kpi-value conta-egreso">{money(r.inventario.resumen.ventasPerdidasValor)}</span>
                <span className="conta-kpi-hint">por días sin existencias</span>
              </div>
            </section>

            <div className="dashboard-columns">
              <div className="dashboard-column">
                <div className="card">
                  <div className="card-title"><span>Precisión por método</span></div>
                  {r.pronostico.porMetodo.length === 0 ? (
                    <EmptyState title="Sin predicciones evaluadas" message="Cada predicción se evalúa cuando terminan sus días de horizonte." />
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Método</th><th>Evaluadas</th><th>Error</th><th>Sesgo</th></tr></thead>
                        <tbody>
                          {r.pronostico.porMetodo.map((m) => (
                            <tr key={m.metodo}>
                              <td>{metodoLabel(m.metodo)}</td>
                              <td>{m.evaluadas}</td>
                              <td><Badge tone={tonoError(m.wapePct)}>{pct(m.wapePct)}</Badge></td>
                              <td>{pct(m.sesgoPct)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="card">
                  <div className="card-title"><span>Productos con más problemas de stock</span></div>
                  {r.inventario.resumen.diasProducto === 0 ? (
                    <EmptyState title="Sin historial de stock" message="El stock se registra desde que se inicia el piloto y con cada venta o ajuste." />
                  ) : conProblemas.length === 0 ? (
                    <EmptyState title="Sin problemas de stock" message="Ningún producto se quedó sin existencias ni tuvo merma en el período." />
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Producto</th><th>Días sin stock</th><th>Ventas perdidas</th><th>Merma</th></tr></thead>
                        <tbody>
                          {conProblemas.slice(0, 8).map((p) => (
                            <tr key={p.productoId}>
                              <td>{p.producto}</td>
                              <td>{p.diasSinStock} de {p.diasConDato}</td>
                              <td>{money(p.ventasPerdidasValor)}</td>
                              <td>{money(p.mermaCosto)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="dashboard-column">
                <div className="card">
                  <div className="card-title"><span>Resultado por semana</span></div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Semana del</th><th>Ingresos</th><th>Utilidad</th><th>Merma</th><th>Sin stock</th></tr></thead>
                      <tbody>
                        {r.negocio.semanas.map((s) => (
                          <tr key={s.semana}>
                            <td>{date(`${s.semana}T12:00:00`)}</td>
                            <td>{money(s.ingresos)}</td>
                            <td>{money(s.utilidad)}</td>
                            <td>{money(s.merma)}</td>
                            <td>{pct(s.pctDiasSinStock)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
                    Utilidad = ingresos − costo de lo vendido − gastos − merma. Total del período: <strong>{money(r.negocio.resumen.utilidad)}</strong>.
                  </p>
                </div>

                <div className="card">
                  <div className="card-title"><span>Cómo se mide</span></div>
                  <ul className="muted" style={{ fontSize: 14, paddingLeft: 18, margin: 0, lineHeight: 1.6 }}>
                    <li><strong>Pronóstico:</strong> cada predicción se compara con lo que realmente se vendió en sus días siguientes.</li>
                    <li><strong>Días sin existencias:</strong> la app guarda el stock al cierre de cada día con cada venta, edición o ajuste.</li>
                    <li><strong>Merma:</strong> lo registrado en Inventario como vencido, dañado o perdido.</li>
                    <li><strong>Reporte:</strong> el Excel trae el resumen y los datos originales (ventas, stock diario, ajustes, predicciones y gastos) para rehacer cada cálculo.</li>
                  </ul>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal open={confirmar} title={r?.periodo?.pilotoInicio ? 'Reiniciar piloto' : 'Iniciar piloto'} onClose={() => setConfirmar(false)}>
        <p>
          Desde este momento la app medirá el rendimiento con lo que se registre: ventas, stock de cada día, mermas y
          predicciones. Lo anterior (datos de ejemplo o pruebas) queda fuera del reporte.
        </p>
        {r?.periodo?.pilotoInicio && (
          <p className="muted">El piloto actual empezó el {date(r.periodo.pilotoInicio)}; reiniciarlo mueve la fecha de inicio a hoy. No se borra ningún dato.</p>
        )}
        <div className="form-row">
          <Button type="button" variant="ghost" onClick={() => setConfirmar(false)}>Cancelar</Button>
          <Button type="button" onClick={iniciarPiloto} loading={iniciando}>
            {r?.periodo?.pilotoInicio ? 'Reiniciar' : 'Iniciar piloto'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
