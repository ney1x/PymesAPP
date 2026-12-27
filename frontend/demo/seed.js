/*
 * Datos del modo demo: una tienda de barrio en Barranquilla con ~100 días
 * de ventas, gastos fijos, equipo con roles y mensajes. Todo relativo a la
 * fecha actual para que el demo siempre se vea "al día". Generado con una
 * semilla fija: cada "Reiniciar demo" produce exactamente los mismos datos.
 *
 * Es información de ejemplo, no de un negocio real.
 */
const DIAS_HISTORIA = 100;
const DIA_MS = 24 * 60 * 60 * 1000;
const PASSWORD = 'demo$demo123'; // contraseña "demo123" en el bcrypt del demo

const mulberry32 = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ean13 = (doce) => {
  const suma = doce.split('').reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return doce + ((10 - (suma % 10)) % 10);
};

// peso = popularidad relativa · tendencia = multiplicador al final del período
// cant = cómo compra el cliente: [min, max] unidades, o granel
const PRODUCTOS = [
  // Granos
  { nombre: 'Arroz Diana 1 kg', categoria: 'Granos', precio: 4800, costo: 3600, codigo: '770200100101', stock: 64, min: 20, max: 120, peso: 7, cant: [1, 2] },
  { nombre: 'Arroz a granel', categoria: 'Granos', precio: 2800, costo: 2100, interno: true, granel: 'lb', stock: 30000, min: 6000, max: 60000, peso: 9, granelRango: [1, 5] },
  { nombre: 'Fríjol cargamanto a granel', categoria: 'Granos', precio: 6500, costo: 4900, interno: true, granel: 'lb', stock: 11500, min: 3000, max: 25000, peso: 3, granelRango: [1, 2] },
  { nombre: 'Azúcar a granel', categoria: 'Granos', precio: 2600, costo: 1950, interno: true, granel: 'lb', stock: 26000, min: 6000, max: 40000, peso: 7, granelRango: [1, 4], tendencia: 1.15 },
  { nombre: 'Lentejas 500 g', categoria: 'Granos', precio: 3900, costo: 2800, codigo: '770200100102', stock: 36, min: 10, max: 60, peso: 2, cant: [1, 2] },
  // Despensa
  { nombre: 'Aceite Premier 1 L', categoria: 'Despensa', precio: 12500, costo: 9800, codigo: '770200100201', stock: 22, min: 8, max: 40, peso: 3, cant: [1, 1] },
  { nombre: 'Aceite a granel', categoria: 'Despensa', precio: 11000, costo: 8300, interno: true, granel: 'L', stock: 18000, min: 4000, max: 40000, peso: 4, granelVol: true },
  { nombre: 'Panela x2', categoria: 'Despensa', precio: 5200, costo: 3900, codigo: '770200100202', stock: 30, min: 10, max: 50, peso: 3, cant: [1, 2] },
  { nombre: 'Sal Refisal 500 g', categoria: 'Despensa', precio: 1900, costo: 1300, codigo: '770200100203', stock: 40, min: 10, max: 60, peso: 2, cant: [1, 1] },
  { nombre: 'Café Sello Rojo 250 g', categoria: 'Despensa', precio: 9800, costo: 7600, codigo: '770200100204', stock: 18, min: 6, max: 30, peso: 3, cant: [1, 1] },
  { nombre: 'Pasta Doria 250 g', categoria: 'Despensa', precio: 2700, costo: 1900, codigo: '770200100205', stock: 48, min: 12, max: 80, peso: 4, cant: [1, 3] },
  { nombre: 'Atún Van Camps 160 g', categoria: 'Despensa', precio: 9400, costo: 7200, codigo: '770200100206', stock: 15, min: 6, max: 30, peso: 2, cant: [1, 2] },
  { nombre: 'Salsa de ajo importada', categoria: 'Despensa', precio: 14900, costo: 13900, codigo: '770200100207', stock: 26, min: 4, max: 20, peso: 0.25, cant: [1, 1], tendencia: 0.5 },
  // Bebidas
  { nombre: 'Gaseosa Coca-Cola 1.5 L', categoria: 'Bebidas', precio: 6800, costo: 5100, codigo: '770200100301', stock: 9, min: 12, max: 48, peso: 6, cant: [1, 2] },
  { nombre: 'Cerveza Águila lata 330 ml', categoria: 'Bebidas', precio: 3200, costo: 2450, codigo: '770200100302', stock: 190, min: 48, max: 288, peso: 7, cant: [2, 6], caja: { unidades: 24, codigo: '770200100399', precio: 72000, costo: 56000, prob: 0.12 }, finDeSemana: 1.8 },
  { nombre: 'Agua Cristal 600 ml', categoria: 'Bebidas', precio: 1800, costo: 1100, codigo: '770200100303', stock: 70, min: 24, max: 120, peso: 4, cant: [1, 3] },
  { nombre: 'Jugo Hit 1 L', categoria: 'Bebidas', precio: 4900, costo: 3700, codigo: '770200100304', stock: 20, min: 8, max: 36, peso: 2, cant: [1, 1] },
  { nombre: 'Vino Gato Negro 750 ml', categoria: 'Bebidas', precio: 32000, costo: 29500, codigo: '770200100305', stock: 14, min: 3, max: 12, peso: 0.2, cant: [1, 1], tendencia: 0.4 },
  // Lácteos
  { nombre: 'Leche Alquería 1 L', categoria: 'Lácteos', precio: 4300, costo: 3500, codigo: '770200100401', stock: 7, min: 24, max: 80, peso: 9, cant: [1, 2], tendencia: 1.35 },
  { nombre: 'Huevo AA', categoria: 'Lácteos', precio: 650, costo: 480, codigo: '770200100402', stock: 210, min: 90, max: 360, peso: 8, cant: [3, 12], caja: { unidades: 30, codigo: '770200100499', precio: 17500, costo: 13800, prob: 0.15 } },
  { nombre: 'Queso costeño a granel', categoria: 'Lácteos', precio: 12000, costo: 9000, interno: true, granel: 'lb', stock: 5200, min: 2000, max: 10000, peso: 4, granelRango: [0.5, 1.5] },
  { nombre: 'Mantequilla 125 g', categoria: 'Lácteos', precio: 4200, costo: 3100, codigo: '770200100403', stock: 16, min: 6, max: 30, peso: 1.5, cant: [1, 1] },
  // Aseo
  { nombre: 'Jabón Rey barra', categoria: 'Aseo', precio: 3100, costo: 2200, codigo: '770200100501', stock: 34, min: 10, max: 50, peso: 2.5, cant: [1, 2] },
  { nombre: 'Detergente Fab 500 g', categoria: 'Aseo', precio: 6900, costo: 5200, codigo: '770200100502', stock: 21, min: 8, max: 36, peso: 2, cant: [1, 1] },
  { nombre: 'Papel higiénico x4', categoria: 'Aseo', precio: 6200, costo: 4700, codigo: '770200100503', stock: 5, min: 8, max: 40, peso: 2.5, cant: [1, 1] },
  // Snacks
  { nombre: 'Papas Margarita 25 g', categoria: 'Snacks', precio: 2800, costo: 2000, codigo: '770200100601', stock: 44, min: 15, max: 80, peso: 5, cant: [1, 3] },
  { nombre: 'Chocorramo', categoria: 'Snacks', precio: 2900, costo: 2100, codigo: '770200100602', stock: 30, min: 12, max: 60, peso: 4, cant: [1, 2] },
  // Panadería
  { nombre: 'Pan tajado Bimbo', categoria: 'Panadería', precio: 6900, costo: 5300, codigo: '770200100701', stock: 12, min: 5, max: 20, peso: 2.5, cant: [1, 1] },
  { nombre: 'Pan francés', categoria: 'Panadería', precio: 500, costo: 280, interno: true, stock: 60, min: 30, max: 120, peso: 7, cant: [2, 8] },
];

// Factor por día de la semana (0 = domingo).
const FACTOR_DOW = [1.2, 0.85, 0.9, 0.92, 1.0, 1.15, 1.35];
const HORAS = [7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21];

module.exports = function seedDemo(prisma) {
  const raw = prisma.$demo.insertRaw;
  const rand = mulberry32(20261019);
  const between = (a, b) => a + rand() * (b - a);
  const int = (a, b) => Math.floor(between(a, b + 1));

  const hoy = new Date();
  const inicioHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const haceDias = (n, h = 9, m = 0) => {
    const d = new Date(inicioHoy.getTime() - n * DIA_MS);
    d.setHours(h, m, 0, 0);
    return d;
  };
  const creadoEn = haceDias(DIAS_HISTORIA + 5);

  // ---- Usuarios
  raw('user', [
    { id: 1, nombre: 'Marta Pérez', email: 'dueno@pymesapp.demo', password: PASSWORD, telefono: '300 555 0101', emailVerificado: true, createdAt: creadoEn },
    { id: 2, nombre: 'Laura Gómez', email: 'vendedor@pymesapp.demo', password: PASSWORD, telefono: '300 555 0102', emailVerificado: true, createdAt: creadoEn },
    { id: 3, nombre: 'Carlos Díaz', email: 'inventario@pymesapp.demo', password: PASSWORD, telefono: '300 555 0103', emailVerificado: true, createdAt: creadoEn },
    { id: 4, nombre: 'Andrés Ruiz', email: 'analista@pymesapp.demo', password: PASSWORD, telefono: '300 555 0104', emailVerificado: true, createdAt: creadoEn },
  ]);

  // ---- PYME y sede
  raw('pyme', [
    {
      id: 1, nombre: 'Tienda La Esquina', tipo: 'TIENDA', sector: 'Comercio minorista', ciudad: 'Barranquilla',
      direccion: 'Cra. 43 #72-15, El Prado', telefono: '605 555 0100',
      descripcion: 'Tienda de barrio con víveres, bebidas y granos a granel.', userId: 1, createdAt: creadoEn,
    },
  ]);
  raw('sede', [{ id: 1, pymeId: 1, nombre: 'Principal', direccion: 'Cra. 43 #72-15', ciudad: 'Barranquilla', createdAt: creadoEn }]);

  // ---- Equipo
  raw('pyme_membresia', [
    { id: 1, userId: 2, pymeId: 1, sedeId: 1, rol: 'VENDEDOR', estado: 'ACEPTADA', invitadoPorId: 1, createdAt: creadoEn, respondidoAt: creadoEn },
    { id: 2, userId: 3, pymeId: 1, sedeId: null, rol: 'INVENTARIO', estado: 'ACEPTADA', invitadoPorId: 1, createdAt: creadoEn, respondidoAt: creadoEn },
    { id: 3, userId: 4, pymeId: 1, sedeId: null, rol: 'ANALISTA', estado: 'ACEPTADA', invitadoPorId: 1, createdAt: haceDias(3), respondidoAt: haceDias(2), decisionVistaPorOwner: false },
  ]);

  // ---- Productos + inventario
  let interno = 0;
  const productos = PRODUCTOS.map((p, i) => {
    const codigo = p.interno ? ean13(`2001${String(1000 + ++interno).padStart(8, '0')}`) : ean13(p.codigo);
    return {
      ...p,
      id: i + 1,
      codigoFinal: codigo,
    };
  });
  raw(
    'producto',
    productos.map((p) => ({
      id: p.id, pymeId: 1, sedeId: 1, nombre: p.nombre, codigo: p.codigoFinal, categoria: p.categoria,
      precioVenta: p.precio, costo: p.costo, leadTimeDias: p.granel ? 5 : 7, stockSeguridad: 0,
      granel: !!p.granel, unidadVenta: p.granel || null,
      unidadesPorCaja: p.caja ? p.caja.unidades : null,
      codigoCaja: p.caja ? ean13(p.caja.codigo) : null,
      precioCaja: p.caja ? p.caja.precio : null,
      costoCaja: p.caja ? p.caja.costo : null,
      createdAt: creadoEn,
    }))
  );
  raw(
    'inventario',
    productos.map((p) => ({
      id: p.id, productoId: p.id, sedeId: 1, stockActual: p.stock, stockMinimo: p.min, stockMaximo: p.max,
      ubicacion: p.granel ? 'Mostrador' : 'Estantería',
    }))
  );

  // ---- Ventas (facturas de 1 a 4 líneas)
  const facturas = [];
  const ventas = [];
  let facturaId = 0;
  let ventaId = 0;
  const pesoTotal = (dia, finSemana) =>
    productos.map((p) => {
      const avance = dia / DIAS_HISTORIA; // 0 = inicio, 1 = hoy
      const tendencia = 1 + ((p.tendencia ?? 1) - 1) * avance;
      return p.peso * tendencia * (finSemana && p.finDeSemana ? p.finDeSemana : 1);
    });
  const elegir = (pesos) => {
    const total = pesos.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    for (let i = 0; i < pesos.length; i++) {
      r -= pesos[i];
      if (r <= 0) return i;
    }
    return pesos.length - 1;
  };

  const lineaDe = (p) => {
    if (p.granel) {
      const factor = p.granel === 'L' ? 1000 : 500;
      const precioBase = p.precio / factor;
      const costoBase = p.costo / factor;
      if (rand() < 0.35) {
        // por importe: "deme $2.000 de arroz"
        const importe = [1000, 2000, 2000, 3000, 5000][int(0, 4)];
        const base = Math.max(1, Math.round(importe / precioBase));
        return { cantidad: base, presentacion: 'GRANEL', factor: 1, precioUnitario: precioBase, costoUnitario: costoBase, total: importe };
      }
      const medidas = p.granelVol ? [0.25, 0.5, 0.5, 1] : [0.5, 1, 1, 1.5, 2, 3].filter((x) => x >= p.granelRango[0] && x <= p.granelRango[1]);
      const medida = medidas[int(0, medidas.length - 1)] || 1;
      const base = Math.round(medida * factor);
      const total = Math.round((base * precioBase) / 50) * 50;
      return { cantidad: base, presentacion: 'GRANEL', factor: 1, precioUnitario: precioBase, costoUnitario: costoBase, total };
    }
    if (p.caja && rand() < p.caja.prob) {
      return { cantidad: 1, presentacion: 'CAJA', factor: p.caja.unidades, precioUnitario: p.caja.precio, costoUnitario: p.caja.costo, total: p.caja.precio };
    }
    const cantidad = int(p.cant[0], p.cant[1]);
    return { cantidad, presentacion: 'UNIDAD', factor: 1, precioUnitario: p.precio, costoUnitario: p.costo, total: p.precio * cantidad };
  };

  for (let d = DIAS_HISTORIA; d >= 0; d--) {
    const fechaDia = haceDias(d);
    const dow = fechaDia.getDay();
    const avance = (DIAS_HISTORIA - d) / DIAS_HISTORIA;
    const finSemana = dow === 0 || dow === 5 || dow === 6;
    let n = Math.round(40 * FACTOR_DOW[dow] * (0.92 + 0.16 * avance) * between(0.85, 1.15));
    if (d === 0) {
      const horaActual = hoy.getHours() + hoy.getMinutes() / 60;
      n = Math.max(4, Math.round(n * Math.min(1, Math.max(0.15, (horaActual - 7) / 14))));
    }
    const pesos = pesoTotal(DIAS_HISTORIA - d, finSemana);
    const horasValidas = d === 0 ? HORAS.filter((h) => h <= Math.max(7, hoy.getHours() - 1)) : HORAS;
    for (let f = 0; f < n; f++) {
      const fecha = haceDias(d, horasValidas[int(0, horasValidas.length - 1)], int(0, 59));
      const nLineas = rand() < 0.45 ? 1 : rand() < 0.7 ? 2 : rand() < 0.85 ? 3 : 4;
      const usados = new Set();
      const lineas = [];
      for (let l = 0; l < nLineas; l++) {
        const idx = elegir(pesos);
        if (usados.has(idx)) continue;
        usados.add(idx);
        lineas.push({ p: productos[idx], ...lineaDe(productos[idx]) });
      }
      const total = lineas.reduce((a, l) => a + l.total, 0);
      facturaId += 1;
      const redondeo = [1000, 2000, 5000, 10000, 20000, 50000].find((b) => b >= total) || total;
      const montoRecibido = rand() < 0.4 ? total : Math.ceil(total / redondeo) * redondeo;
      facturas.push({ id: facturaId, pymeId: 1, sedeId: 1, total, montoRecibido, fecha });
      for (const l of lineas) {
        ventaId += 1;
        ventas.push({
          id: ventaId, pymeId: 1, sedeId: 1, productoId: l.p.id, facturaId, cantidad: l.cantidad,
          presentacion: l.presentacion, factorPresentacion: l.factor,
          precioUnitario: l.precioUnitario, costoUnitario: l.costoUnitario, total: l.total, fecha,
        });
      }
    }
  }
  raw('factura', facturas);
  raw('venta', ventas);

  // ---- Gastos fijos y puntuales (últimos 4 meses)
  const gastos = [];
  for (let m = 3; m >= 0; m--) {
    const base = new Date(hoy.getFullYear(), hoy.getMonth() - m, 1);
    const enMes = (dia, h = 10) => {
      const f = new Date(base.getFullYear(), base.getMonth(), dia, h, 0, 0);
      return f <= hoy ? f : null;
    };
    const add = (categoria, descripcion, monto, dia) => {
      const fecha = enMes(dia);
      if (fecha) gastos.push({ pymeId: 1, sedeId: 1, categoria, descripcion, monto, fecha, registradoPorId: 1, createdAt: fecha });
    };
    add('ARRIENDO', 'Arriendo del local', 1100000, 3);
    add('NOMINA', 'Ayudante de mostrador', 1300000, 28);
    add('SERVICIOS', 'Energía, agua e internet', 290000 + int(-30, 60) * 1000, 12);
    add('TRANSPORTE', 'Acarreos y domicilios', 95000 + int(-15, 25) * 1000, 17);
    if (m % 2 === 1) add('IMPUESTOS', 'Industria y comercio (ICA)', 185000, 20);
    if (m === 2) add('MANTENIMIENTO', 'Arreglo de la nevera de lácteos', 160000, 9);
    if (m === 1) add('MARKETING', 'Volantes y aviso del local', 80000, 6);
  }
  raw('gasto', gastos);

  // ---- Mensajes internos
  raw('mensaje', [
    { pymeId: 1, remitenteId: 2, destinatarioId: 1, prioridad: 'ALTA', contenido: 'Doña Marta, se está acabando la leche: quedan pocas en la nevera y hoy la han pedido mucho.', leido: false, createdAt: haceDias(0, Math.max(8, hoy.getHours() - 2)) },
    { pymeId: 1, remitenteId: 3, destinatarioId: 1, prioridad: 'NORMAL', contenido: 'Llegó el pedido de arroz Diana, ya lo cargué al inventario.', leido: true, createdAt: haceDias(2, 11) },
  ]);

  return productos;
};
