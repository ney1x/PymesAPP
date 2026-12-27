/*
 * Entrada del modo demo: la misma App del frontend, más una barra flotante
 * para entrar con un rol de ejemplo, reiniciar los datos y ver los códigos
 * de verificación que en la app real llegan por correo.
 */
import './android-puente';
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from '../src/App';
import '../src/styles.css';
import client, { demoServer } from './client.mjs';

// Dentro de la app instalada (Windows/Electron o Android/WebView) no se
// muestra el panel del modo demo: se entra por el login normal. El HTML
// suelto, usado para presentar en clase, sí lo muestra.
const ES_APP_INSTALADA = /Electron\/|; wv\)/.test(navigator.userAgent);

const ROLES = [
  { email: 'dueno@pymesapp.demo', nombre: 'Marta', rol: 'Dueña', ruta: '/dashboard' },
  { email: 'vendedor@pymesapp.demo', nombre: 'Laura', rol: 'Vendedora', ruta: '/ventas' },
  { email: 'inventario@pymesapp.demo', nombre: 'Carlos', rol: 'Inventario', ruta: '/inventario' },
  { email: 'analista@pymesapp.demo', nombre: 'Andrés', rol: 'Analista', ruta: '/dashboard' },
];

const css = `
.demo-dock{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:60;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;max-width:calc(100vw - 24px)}
.demo-pill{display:flex;align-items:center;gap:8px;background:var(--navy,#102A43);color:#fff;border:0;border-radius:999px;padding:7px 14px 7px 10px;font-size:12.5px;font-weight:600;box-shadow:0 12px 32px rgba(16,42,67,.22);cursor:pointer;min-height:34px}
.demo-pill .dot{width:8px;height:8px;border-radius:99px;background:var(--accent,#D99000)}
.demo-pill span.sub{color:#9DB2C6;font-weight:500}
.demo-panel{background:#fff;border:1px solid var(--border,#D9E2EC);border-radius:12px;box-shadow:0 12px 32px rgba(16,42,67,.18);padding:16px;width:360px;max-width:calc(100vw - 24px);margin-bottom:8px;color:var(--text,#172B4D)}
.demo-panel h4{margin:0 0 2px;font-size:14px;font-weight:700;letter-spacing:-.01em}
.demo-panel p{margin:0 0 12px;font-size:12.5px;color:var(--muted,#556C82);line-height:1.5}
.demo-roles{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
.demo-role{text-align:left;border:1px solid var(--border-strong,#C1CEDC);background:#fff;border-radius:8px;padding:9px 10px;cursor:pointer;font:inherit;color:inherit;min-height:44px}
.demo-role:hover{border-color:var(--navy-3,#486581);background:var(--surface-alt,#F1F4F9)}
.demo-role b{display:block;font-size:13px;font-weight:600}
.demo-role small{font-size:11.5px;color:var(--muted,#556C82)}
.demo-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;border-top:1px solid var(--border,#D9E2EC);padding-top:10px;font-size:11.5px;color:var(--muted,#556C82)}
.demo-reset{border:0;background:var(--danger-soft,#FBEAEA);color:var(--danger,#C94C4C);border-radius:8px;padding:7px 10px;font:inherit;font-weight:600;cursor:pointer}
.demo-toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:70;background:#fff;border:1px solid var(--border,#D9E2EC);border-radius:12px;box-shadow:0 12px 32px rgba(16,42,67,.18);padding:12px 16px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:13px;color:var(--text,#172B4D);max-width:calc(100vw - 24px)}
.demo-toast strong{font-size:20px;letter-spacing:4px;color:var(--accent-strong,#B87A00);margin-left:6px;font-variant-numeric:tabular-nums}
.demo-loading{position:fixed;inset:0;display:grid;place-items:center;background:#F7F9FC;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#556C82;font-size:14px;z-index:80}
`;

function DemoDock() {
  const [abierto, setAbierto] = useState(false);
  const [enLogin, setEnLogin] = useState(() => window.location.hash.startsWith('#/login') || !localStorage.getItem('user'));
  const [codigo, setCodigo] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const onHash = () => setEnLogin(window.location.hash.startsWith('#/login') || !localStorage.getItem('user'));
    const onCodigo = (e) => {
      setCodigo(e.detail);
      setTimeout(() => setCodigo(null), 25000);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('pymesapp-demo-codigo', onCodigo);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('pymesapp-demo-codigo', onCodigo);
    };
  }, []);

  const entrarComo = async (r) => {
    setOcupado(true);
    try {
      const res = await client.post('/auth/login', { email: r.email, password: 'demo123' });
      localStorage.setItem('user', JSON.stringify(res.user));
      window.location.hash = `#${r.ruta}`;
      window.location.reload();
    } finally {
      setOcupado(false);
    }
  };

  const reiniciar = () => {
    if (!window.confirm('¿Reiniciar el demo? Se borran las ventas, productos y cambios hechos en este navegador y se vuelven a cargar los datos de ejemplo.')) return;
    demoServer.reset();
    window.location.hash = '#/login';
    window.location.reload();
  };

  const mostrarPanel = abierto || enLogin;

  return (
    <>
      <style>{css}</style>
      {codigo && <AvisoCodigo codigo={codigo} />}
      {!ES_APP_INSTALADA && (
      <div className="demo-dock">
        {mostrarPanel && (
          <div className="demo-panel">
            <h4>Prototipo PymesAPP · modo demo</h4>
            <p>
              Funciona sin internet ni servidor. Datos de ejemplo de una tienda de barrio en Barranquilla.
              Entra con un rol para ver qué puede hacer cada persona:
            </p>
            <div className="demo-roles">
              {ROLES.map((r) => (
                <button key={r.email} type="button" className="demo-role" disabled={ocupado} onClick={() => entrarComo(r)}>
                  <b>{r.rol}</b>
                  <small>{r.nombre} · {r.email.split('@')[0]}</small>
                </button>
              ))}
            </div>
            <div className="demo-foot">
              <span>Correo de cualquier rol + clave <b>demo123</b></span>
              <button type="button" className="demo-reset" onClick={reiniciar}>Reiniciar datos</button>
            </div>
          </div>
        )}
        {!enLogin && (
          <button type="button" className="demo-pill" onClick={() => setAbierto((v) => !v)} aria-expanded={abierto}>
            <span className="dot" /> Modo demo <span className="sub">{abierto ? 'cerrar' : 'cambiar rol · reiniciar'}</span>
          </button>
        )}
      </div>
      )}
    </>
  );
}

// El código de verificación / recuperación que en la app real llega por
// correo. Se muestra también en la app instalada: sin él no se puede
// terminar un registro.
function AvisoCodigo({ codigo }) {
  return (
    <div className="demo-toast" role="status">
      Código de {codigo.tipo} para {codigo.destinatario}:<strong>{codigo.codigo}</strong>
      <div style={{ fontSize: 11.5, color: 'var(--muted,#556C82)', marginTop: 2 }}>
        Sin servidor de correo en esta versión: el código se muestra aquí.
      </div>
    </div>
  );
}

function Arranque() {
  const [listo, setListo] = useState(false);
  useEffect(() => {
    // Primera vez: siembra la base y calcula predicciones (≈1 s).
    demoServer.ready().then(() => setListo(true));
  }, []);
  if (!listo) {
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', background: '#F7F9FC', color: '#556C82', fontFamily: 'Inter, -apple-system, Segoe UI, Roboto, Arial, sans-serif', fontSize: 14 }}>
        Preparando la tienda de ejemplo…
      </div>
    );
  }
  return (
    <>
      <App />
      <DemoDock />
    </>
  );
}

if (!window.location.hash) window.location.hash = '#/';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Arranque />
  </React.StrictMode>
);
