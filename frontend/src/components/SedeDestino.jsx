import React, { useEffect, useState } from 'react';
import { pymesApi } from '../api';
import { ErrorBox } from './ui';

// Valor de "sin sede": distinto de '' para no confundirlo con "aún no elige".
const TODA_LA_PYME = 'toda';

/**
 * Sede donde se crea un producto. Solo se pregunta si hay más de una posible;
 * el backend decide cuáles ofrece según el rol. `resolver()` devuelve lo que se
 * manda en el request o lanza un error si falta elegir.
 */
export function useSedeDestino(pymeId, valor) {
  // Se guarda con su PYME: una respuesta atrasada de la anterior no debe usarse.
  const [respuesta, setRespuesta] = useState(null);
  useEffect(() => {
    if (!pymeId) return undefined;
    let vigente = true;
    setRespuesta(null);
    pymesApi.sedes.destino(pymeId, 'gestionarProductos')
      .then((data) => vigente && setRespuesta({ pymeId, data }))
      .catch((err) => vigente && setRespuesta({ pymeId, error: err.message || 'error desconocido' }));
    return () => { vigente = false; };
  }, [pymeId]);
  const actual = respuesta?.pymeId === pymeId ? respuesta : null;
  const loading = !!pymeId && !actual;
  const data = pymeId ? actual?.data : null;
  const error = pymeId ? actual?.error : null;
  const opciones = (data?.sedes || []).map((s) => ({ valor: String(s.id), nombre: s.nombre }));
  const preguntar = !loading && opciones.length > 1;
  if (preguntar && data.todaLaPyme) opciones.push({ valor: TODA_LA_PYME, nombre: 'Toda la PYME (sin sede)' });
  const elegida = opciones.some((o) => o.valor === String(valor)) ? String(valor) : '';

  const resolver = () => {
    if (loading) throw new Error('Espera a que carguen las sedes.');
    if (error) throw new Error('No se pudieron cargar las sedes. Cierra e inténtalo de nuevo.');
    if (!preguntar) return {};
    if (!elegida) throw new Error('Selecciona la sede.');
    return { sedeId: elegida === TODA_LA_PYME ? null : Number(elegida) };
  };

  return { opciones, preguntar, elegida, error, resolver };
}

export default function SedeDestino({ id, sede, onChange }) {
  if (sede.error) return <ErrorBox error={`No se pudieron cargar las sedes: ${sede.error}`} />;
  if (!sede.preguntar) return null;
  return (
    <div className="form-group">
      <label htmlFor={id}>Sede</label>
      <select id={id} value={sede.elegida} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Selecciona una sede</option>
        {sede.opciones.map((o) => (
          <option key={o.valor} value={o.valor}>{o.nombre}</option>
        ))}
      </select>
    </div>
  );
}
