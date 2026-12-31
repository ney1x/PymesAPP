// Unidades de venta a granel. Espejo de backend/src/lib/unidades.util.js.
//
// El stock y `venta.cantidad` de un producto granel viven SIEMPRE en la
// unidad base (gramos para peso, mililitros para volumen), como entero.
// `producto.unidadVenta` es solo la unidad en la que el comerciante piensa
// el precio y teclea las cantidades.
//
// libra = 500 g (la de la tienda, no la de 453,592 g). onza = 500/16 = 31,25 g.

export const GRAMOS_POR = { kg: 1000, lb: 500, oz: 31.25, g: 1 };
export const ML_POR = { L: 1000, ml: 1 };
export const FACTOR_BASE = { ...GRAMOS_POR, ...ML_POR };

export const UNIDADES_PESO = Object.keys(GRAMOS_POR); // ['kg','lb','oz','g']
export const UNIDADES_VOLUMEN = Object.keys(ML_POR); // ['L','ml']
export const UNIDADES_GRANEL = [...UNIDADES_PESO, ...UNIDADES_VOLUMEN];

// Múltiplo al que se redondea el total de una venta a granel POR MEDIDA.
export const REDONDEO_GRANEL = 50;

export const ETIQUETA_UNIDAD = {
  kg: 'kilo', lb: 'libra', oz: 'onza', g: 'gramo', L: 'litro', ml: 'mililitro',
};

// Cómo se vende el producto, en texto corto para etiquetas y avisos:
// "por unidad" / "por libra" / "por litro"…
export const modoVentaTexto = (producto) =>
  producto?.granel && producto?.unidadVenta
    ? `por ${ETIQUETA_UNIDAD[producto.unidadVenta] || producto.unidadVenta}`
    : 'por unidad';

export const esVolumen = (u) => u in ML_POR;
export const dimensionDe = (u) => (u in ML_POR ? 'VOLUMEN' : u in GRAMOS_POR ? 'PESO' : null);
export const unidadBaseDe = (u) => (esVolumen(u) ? 'ml' : 'g');
export const factorBase = (u) => FACTOR_BASE[u] ?? null;

// Unidades que el cajero puede usar para teclear una medida de un producto
// cuya unidad de venta es `unidadVenta` (misma dimensión).
export const unidadesCompatibles = (unidadVenta) =>
  (dimensionDe(unidadVenta) === 'VOLUMEN' ? UNIDADES_VOLUMEN : UNIDADES_PESO);

// $ por unidad base (g/ml), a partir del precio por `unidadVenta`.
export const precioPorBase = (precioVenta, unidadVenta) => {
  const f = factorBase(unidadVenta);
  return f ? precioVenta / f : precioVenta;
};

// valor en `unidad` -> unidad base (g/ml), entero
export const aBase = (valorEnUnidad, unidad) => {
  const f = factorBase(unidad);
  const n = Number(valorEnUnidad);
  return f && Number.isFinite(n) ? Math.round(n * f) : null;
};

// unidad base (g/ml, entero) -> texto legible: 750 -> "1,5 lb"
export function formatDesdeBase(base, unidadVenta, { conUnidad = true, maxDecimales = 3 } = {}) {
  const f = factorBase(unidadVenta);
  if (!f || base == null || Number.isNaN(Number(base))) return '—';
  const v = base / f;
  const txt = (Number.isInteger(v) ? String(v) : Number(v.toFixed(maxDecimales)).toString()).replace('.', ',');
  return conUnidad ? `${txt} ${unidadVenta}` : txt;
}

// Cantidad en la unidad en que se piensa el producto: piezas, o libras/
// litros… para granel (que llega en g/ml). Para promedios y gráficas.
export const cantidadEnUnidadVenta = (base, producto) => {
  const n = Number(base) || 0;
  const f = producto?.granel ? factorBase(producto.unidadVenta) : null;
  return f ? Math.round((n / f) * 10) / 10 : n;
};

// Valores de un formulario o archivo: el stock guardado (g/ml en granel) se ve y
// se teclea en la unidad de venta, como número y sin formato.
export const enUnidadVenta = (base, producto) => {
  const f = producto?.granel ? factorBase(producto.unidadVenta) : null;
  return f ? Math.round((Number(base) / f) * 1000) / 1000 : base;
};

// Inverso de `enUnidadVenta` para los tres campos de stock del formulario de
// producto. Los tres se comparan entre sí, así que van en la misma unidad.
export const stockDesdeForm = (form) => {
  const enBase = (v) => (form.granel ? aBase(v, form.unidadVenta) : Number(v));
  return {
    stockActual: enBase(form.stockActual),
    stockMinimo: enBase(form.stockMinimo),
    stockSeguridad: enBase(form.stockSeguridad),
  };
};

// Cifra y unidad por separado, para pintarlas con distinto tamaño. Con tres
// decimales: 20 g son 0,04 lb, no 0.
export const partesCantidad = (base, producto) =>
  producto?.granel && factorBase(producto.unidadVenta)
    ? { valor: formatDesdeBase(Math.round(base), producto.unidadVenta, { conUnidad: false }), unidad: producto.unidadVenta }
    : { valor: String(Math.round(base)), unidad: 'uds' };

// Stock dentro de una frase: "2 lb", o solo el número si se cuenta por pieza.
export const textoStock = (base, producto) => {
  const { valor, unidad } = partesCantidad(base, producto);
  return producto?.granel ? `${valor} ${unidad}` : valor;
};

// Conteo que no puede sumar piezas con gramos: "25 unidades y 2 productos a granel".
export const textoPiezasYGranel = (piezas, granel) => {
  const texto = `${String(piezas || 0).replace('.', ',')} unidades`;
  return granel ? `${texto} y ${granel} producto${granel === 1 ? '' : 's'} a granel` : texto;
};

// Texto corto: "251 uds" / "63,3 lb".
export const textoCantidad = (base, producto) =>
  producto?.granel && factorBase(producto.unidadVenta)
    ? `${String(cantidadEnUnidadVenta(base, producto)).replace('.', ',')} ${producto.unidadVenta}`
    : `${Number(base) || 0} uds`;

// Resuelve una línea de carrito a granel en el front (mismo cálculo que
// backend/src/services/facturas.service.js resolverLineaGranel) para la
// vista previa en vivo y la validación de stock antes de confirmar.
export function calcularGranel({ modo, valor, unidad, unidadVenta, precioVenta }) {
  const v = Number(String(valor).replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return { base: 0, total: 0, invalido: true };

  const precioBase = precioPorBase(precioVenta, unidadVenta);
  if (modo === 'IMPORTE') {
    const total = Math.round(v);
    return { base: Math.max(1, Math.round(v / precioBase)), total };
  }

  const unidadEntrada =
    unidad && dimensionDe(unidad) === dimensionDe(unidadVenta) ? unidad : unidadVenta;
  const base = Math.max(1, aBase(v, unidadEntrada));
  const total = Math.round((base * precioBase) / REDONDEO_GRANEL) * REDONDEO_GRANEL;
  return { base, total };
}
