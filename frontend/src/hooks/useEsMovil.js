import { useEffect, useState } from 'react';

// Mismo corte que las tarjetas de una columna en styles.css. Recharts dibuja en
// SVG con medidas fijas (ancho del eje, separación), que CSS no puede cambiar.
const CONSULTA = '(max-width: 640px)';

export function useEsMovil() {
  const [esMovil, setEsMovil] = useState(() => window.matchMedia(CONSULTA).matches);
  useEffect(() => {
    const mq = window.matchMedia(CONSULTA);
    const actualizar = () => setEsMovil(mq.matches);
    actualizar();
    mq.addEventListener('change', actualizar);
    return () => mq.removeEventListener('change', actualizar);
  }, []);
  return esMovil;
}
