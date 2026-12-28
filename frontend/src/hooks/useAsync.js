import { useCallback, useState, useEffect, useRef } from 'react';

export function useAsync(fn, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Al cambiar de filtro puede llegar tarde la respuesta anterior: solo cuenta la
  // del último pedido.
  const ultimo = useRef(0);

  const run = useCallback(
    async (...args) => {
      const pedido = ++ultimo.current;
      const vigente = () => pedido === ultimo.current;
      setLoading(true);
      setError(null);
      try {
        const result = await fn(...args);
        if (vigente()) setData(result);
        return result;
      } catch (err) {
        if (vigente()) setError(err.message || 'Ocurrió un error');
        return null;
      } finally {
        if (vigente()) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps
  );

  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error, run, setData };
}
