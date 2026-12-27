import React, { useEffect, useState } from 'react';
import { inventarioApi } from '../api';
import { Modal, Button, ErrorBox } from './ui';
import { formatDesdeBase, esVolumen } from '../constants/unidades';

// Registrar mercancía que sale o entra sin ser una venta. Lo vencido, dañado
// o perdido es la merma que mide el panel de Rendimiento; sin este registro
// esa pérdida no queda en ningún lado.
const MOTIVOS = [
  { id: 'VENCIDO', label: 'Se venció', tipo: 'salida' },
  { id: 'DANADO', label: 'Se dañó', tipo: 'salida' },
  { id: 'PERDIDA', label: 'Se perdió o robó', tipo: 'salida' },
  { id: 'ENTRADA', label: 'Llegó mercancía', tipo: 'entrada' },
  { id: 'CONTEO', label: 'Corregir con un conteo', tipo: 'conteo' },
];

export default function AjusteInventarioModal({ inventario, onClose, onGuardado }) {
  const [motivo, setMotivo] = useState('VENCIDO');
  const [cantidad, setCantidad] = useState('');
  const [nota, setNota] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setMotivo('VENCIDO');
    setCantidad('');
    setNota('');
    setError(null);
  }, [inventario?.id]);

  if (!inventario) return null;
  const p = inventario.producto;
  const granel = p.granel && p.unidadVenta;
  const unidadBase = granel ? (esVolumen(p.unidadVenta) ? 'ml' : 'g') : 'unidades';
  const actual = granel ? formatDesdeBase(inventario.stockActual, p.unidadVenta) : `${inventario.stockActual} unidades`;
  const tipo = MOTIVOS.find((m) => m.id === motivo)?.tipo;

  const guardar = async (e) => {
    e.preventDefault();
    setError(null);
    const n = Math.round(Number(cantidad));
    if (!Number.isFinite(n) || n < (tipo === 'conteo' ? 0 : 1)) {
      setError(tipo === 'conteo' ? 'Escribe cuánto contaste.' : 'La cantidad debe ser mayor que cero.');
      return;
    }
    setSaving(true);
    try {
      const body = { productoId: p.id, motivo, nota: nota || undefined };
      if (tipo === 'conteo') body.stockContado = n;
      else body.cantidad = n;
      const res = await inventarioApi.ajuste(body);
      onGuardado?.(res);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'No se pudo registrar el ajuste');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={!!inventario} title={`Ajuste de inventario · ${p.nombre}`} onClose={onClose}>
      <form onSubmit={guardar}>
        <ErrorBox error={error} />
        <p className="muted" style={{ marginTop: 0 }}>Stock actual: <strong>{actual}</strong></p>
        <div className="form-group">
          <label htmlFor="ajuste-motivo">¿Qué pasó?</label>
          <select id="ajuste-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {MOTIVOS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="ajuste-cantidad">
            {tipo === 'conteo' ? `¿Cuánto hay contando a mano? (${unidadBase})` : `Cantidad (${unidadBase})`}
          </label>
          <input
            id="ajuste-cantidad"
            type="number"
            min={tipo === 'conteo' ? 0 : 1}
            step="1"
            inputMode="numeric"
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value)}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="ajuste-nota">Nota (opcional)</label>
          <input id="ajuste-nota" type="text" maxLength={255} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: lote del martes" />
        </div>
        {tipo === 'salida' && (
          <p className="muted" style={{ fontSize: 13 }}>Se descuenta del stock y se cuenta como merma en el panel de Rendimiento.</p>
        )}
        <div className="form-row">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={saving}>Registrar</Button>
        </div>
      </form>
    </Modal>
  );
}
