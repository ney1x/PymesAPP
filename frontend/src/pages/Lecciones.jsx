import React, { useEffect, useRef, useState } from 'react';
import { leccionesApi } from '../api';
import { useAsync } from '../hooks/useAsync';
import { Spinner, ErrorBox, PageHeader, Badge, Modal, Button, IconButton, EmptyState, date } from '../components/ui';
import { IconEdit, IconPlus, IconTrash } from '../components/Icons';

const REVISION_MS = 3000;
const VACIA = { titulo: '', contenido: '' };

// Lección guardada en un archivo: "# Título" en la primera línea y debajo el texto.
function leerMarkdown(texto) {
  const partes = texto.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').match(/^# (.+)\n([\s\S]*)$/);
  return partes && { titulo: partes[1].trim(), contenido: partes[2].trim() };
}

function EstadoIndice({ leccion }) {
  if (leccion.estado === 'BORRADOR') return <span className="muted">—</span>;
  if (leccion.indiceEstado === 'LISTO') {
    return <Badge tone="success">Lista · {leccion.fragmentos} {leccion.fragmentos === 1 ? 'fragmento' : 'fragmentos'}</Badge>;
  }
  if (leccion.indiceEstado === 'ERROR') {
    return (
      <div>
        <Badge tone="danger">Falló, se reintentará</Badge>
        <div className="muted leccion-error">{leccion.indiceError}</div>
      </div>
    );
  }
  return <Badge>Procesando…</Badge>;
}

function FormularioLeccion({ inicial, onGuardar, onCerrar }) {
  const [form, setForm] = useState({ titulo: inicial.titulo, contenido: inicial.contenido });
  const [guardando, setGuardando] = useState(null);
  const [error, setError] = useState(null);
  const publicada = inicial.estado === 'PUBLICADA';
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));

  const cerrar = () => {
    if (guardando) return;
    const sinCambios = form.titulo === inicial.titulo && form.contenido === inicial.contenido;
    // Un clic fuera del cuadro no debe tirar una lección a medio escribir.
    if (sinCambios || window.confirm('¿Descartar los cambios de esta lección?')) onCerrar();
  };

  const guardar = async (estado) => {
    setGuardando(estado);
    setError(null);
    try {
      await onGuardar({ ...form, estado });
    } catch (err) {
      setError(err.message);
      setGuardando(null);
    }
  };

  return (
    <Modal open title={inicial.id ? 'Editar lección' : 'Nueva lección'} onClose={cerrar}>
      <form onSubmit={(e) => { e.preventDefault(); guardar(publicada ? 'PUBLICADA' : 'BORRADOR'); }}>
        <ErrorBox error={error} />
        <div className="form-group">
          <label htmlFor="leccionTitulo">Título</label>
          <input id="leccionTitulo" value={form.titulo} onChange={cambiar('titulo')} maxLength={200} required />
        </div>
        <div className="form-group">
          <label htmlFor="leccionContenido">Contenido</label>
          <textarea
            id="leccionContenido"
            rows={14}
            value={form.contenido}
            onChange={cambiar('contenido')}
            aria-describedby="leccionAyuda"
            placeholder={'## Anular una factura\nExplica aquí los pasos.'}
          />
          <small id="leccionAyuda" className="hint">
            Empieza cada tema con «## » y un encabezado parecido a como lo preguntaría el usuario. Cada sección se busca por separado.
          </small>
        </div>
        <div className="form-row">
          <Button type="submit" variant="outline" loading={guardando === (publicada ? 'PUBLICADA' : 'BORRADOR')} disabled={!!guardando}>
            {publicada ? 'Guardar cambios' : 'Guardar borrador'}
          </Button>
          {publicada ? (
            <Button type="button" variant="ghost" loading={guardando === 'BORRADOR'} disabled={!!guardando} onClick={() => guardar('BORRADOR')}>
              Pasar a borrador
            </Button>
          ) : (
            <Button
              type="button"
              loading={guardando === 'PUBLICADA'}
              disabled={!!guardando || !form.titulo.trim() || !form.contenido.trim()}
              onClick={() => guardar('PUBLICADA')}
            >
              Publicar
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function Probar({ configuracion }) {
  const [pregunta, setPregunta] = useState('');
  const [resultado, setResultado] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);

  const probar = async (e) => {
    e.preventDefault();
    setCargando(true);
    setError(null);
    setResultado(null);
    try {
      setResultado(await leccionesApi.probar(pregunta));
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="card">
      <form onSubmit={probar}>
        <div className="form-group">
          <label htmlFor="preguntaPrueba">Pregunta</label>
          <input
            id="preguntaPrueba"
            value={pregunta}
            onChange={(e) => setPregunta(e.target.value)}
            maxLength={500}
            placeholder="¿Cómo anulo una factura?"
          />
          <small className="hint">Prueba solo las lecciones publicadas. No queda registrada.</small>
        </div>
        <Button type="submit" loading={cargando} disabled={cargando || !pregunta.trim()}>Probar</Button>
      </form>

      <div aria-live="polite" className="leccion-resultado">
        <ErrorBox error={error} />
        {cargando && <p className="muted">Buscando y redactando. Puede tardar unos segundos…</p>}
        {resultado && (
          <>
            <h3>Respuesta</h3>
            {resultado.respuesta.estado === 'respondida'
              ? <p className="leccion-texto">{resultado.respuesta.texto}</p>
              : <p className="muted">El asistente diría que todavía no sabe responder esto.</p>}
            <h3>Fragmentos encontrados</h3>
            {!resultado.fragmentos.length && <p className="muted">No hay lecciones publicadas y procesadas.</p>}
            <ol className="leccion-fragmentos">
              {resultado.fragmentos.map((f) => (
                <li key={f.id}>
                  <div className="leccion-fragmento-cabecera">
                    <strong>{f.lecciones.map((l) => l.titulo).join(', ')}</strong>
                    <Badge tone={f.supera ? 'success' : 'default'}>
                      {f.puntaje.toFixed(2)} · {f.supera ? 'se usa' : `no llega a ${configuracion.umbral}`}
                    </Badge>
                  </div>
                  <p className="leccion-texto muted">{f.texto}</p>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}

export default function Lecciones() {
  const [tab, setTab] = useState('lecciones');
  const [editando, setEditando] = useState(null); // lección, o { ...VACIA, preguntaId }
  const [borrando, setBorrando] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [error, setError] = useState(null);
  const archivos = useRef(null);

  const datos = useAsync(() => leccionesApi.list());
  const preguntas = useAsync(() => leccionesApi.preguntas());
  const lecciones = datos.data?.lecciones ?? [];
  const configuracion = datos.data?.configuracion;
  const pendientes = preguntas.data?.preguntas ?? [];

  // El índice se calcula en segundo plano: se consulta hasta que termine.
  const procesando = lecciones.some((l) => l.estado === 'PUBLICADA' && l.indiceEstado === 'PENDIENTE');
  useEffect(() => {
    if (!procesando) return undefined;
    const timer = setInterval(() => datos.run(), REVISION_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procesando]);

  const ejecutar = async (accion) => {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      await accion();
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  };

  const guardar = async (form) => {
    if (editando.id) await leccionesApi.update(editando.id, form);
    else await leccionesApi.create(form);
    const { preguntaId } = editando;
    setEditando(null);
    setTab('lecciones');
    datos.run();
    if (preguntaId) descartar(preguntaId);
  };

  const descartar = (id) => ejecutar(async () => {
    await leccionesApi.descartarPregunta(id);
    preguntas.run();
  });

  const cambiarEstado = (leccion) => ejecutar(async () => {
    await leccionesApi.update(leccion.id, { estado: leccion.estado === 'PUBLICADA' ? 'BORRADOR' : 'PUBLICADA' });
    await datos.run();
  });

  const importar = (e) => {
    const elegidos = [...e.target.files];
    e.target.value = '';
    ejecutar(async () => {
      const titulos = new Set(lecciones.map((l) => l.titulo));
      const omitidos = [];
      let creadas = 0;
      try {
        for (const archivo of elegidos) {
          const leccion = leerMarkdown(await archivo.text());
          if (!leccion) omitidos.push(`${archivo.name} (no empieza con «# Título»)`);
          else if (titulos.has(leccion.titulo)) omitidos.push(`${archivo.name} (ya existe)`);
          else {
            await leccionesApi.create(leccion);
            titulos.add(leccion.titulo);
            creadas += 1;
          }
        }
      } finally {
        await datos.run();
        setAviso(`Borradores creados: ${creadas}.${omitidos.length ? ` Omitidos: ${omitidos.join(', ')}.` : ''}`);
      }
    });
  };

  const pestana = (id, texto, cuenta) => (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={tab === id}
      aria-controls="panel-lecciones"
      className={`notif-tab${tab === id ? ' active' : ''}`}
      onClick={() => setTab(id)}
    >
      {texto}
      {cuenta > 0 && <span className="notif-tab-count">{cuenta}</span>}
    </button>
  );

  return (
    <div>
      <PageHeader
        title="Lecciones del asistente"
        subtitle="Lo que el asistente sabe explicar a todos los usuarios."
        actions={(
          <>
            <input ref={archivos} type="file" accept=".md" multiple hidden onChange={importar} />
            <Button variant="outline" disabled={ocupado || !datos.data} onClick={() => archivos.current.click()}>Importar .md</Button>
            <Button onClick={() => setEditando(VACIA)}><IconPlus size={14} aria-hidden="true" /> Nueva lección</Button>
          </>
        )}
      />

      {configuracion && !configuracion.habilitado && (
        <div className="alert alert-info">
          Las lecciones están desactivadas en el chat. Puedes prepararlas y probarlas aquí; se activan en el servidor con RAG_HABILITADO=true.
        </div>
      )}
      <div aria-live="polite">
        <ErrorBox error={error} />
        {aviso && <div className="alert alert-info">{aviso}</div>}
      </div>

      <div className="notif-tabs" role="tablist" aria-label="Lecciones">
        {pestana('lecciones', 'Lecciones', lecciones.length)}
        {pestana('preguntas', 'Sin respuesta', pendientes.length)}
        {pestana('probar', 'Probar')}
      </div>

      <div id="panel-lecciones" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'lecciones' && (
          <div className="card">
            {!datos.data && datos.loading && <Spinner label="Cargando lecciones..." />}
            <ErrorBox error={datos.error} />
            {datos.data && !lecciones.length && (
              <EmptyState title="Aún no hay lecciones" message="Crea la primera o importa archivos .md. Se guardan como borrador." />
            )}
            {lecciones.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Título</th><th>Estado</th><th>Búsqueda</th><th>Actualizada</th><th aria-label="Acciones" /></tr>
                  </thead>
                  <tbody>
                    {lecciones.map((l) => (
                      <tr key={l.id}>
                        <td><strong>{l.titulo}</strong></td>
                        <td><Badge tone={l.estado === 'PUBLICADA' ? 'success' : 'default'}>{l.estado === 'PUBLICADA' ? 'Publicada' : 'Borrador'}</Badge></td>
                        <td><EstadoIndice leccion={l} /></td>
                        <td>{date(l.updatedAt)}</td>
                        <td>
                          <div className="row-actions">
                            <Button size="sm" variant="outline" disabled={ocupado || (l.estado === 'BORRADOR' && !l.contenido.trim())} onClick={() => cambiarEstado(l)}>
                              {l.estado === 'PUBLICADA' ? 'Retirar' : 'Publicar'}
                            </Button>
                            <IconButton label={`Editar ${l.titulo}`} tooltip="Editar" onClick={() => setEditando(l)}>
                              <IconEdit size={14} aria-hidden="true" />
                            </IconButton>
                            <IconButton variant="danger-subtle" label={`Eliminar ${l.titulo}`} tooltip="Eliminar" onClick={() => setBorrando(l)}>
                              <IconTrash size={14} aria-hidden="true" />
                            </IconButton>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'preguntas' && (
          <div className="card">
            <p className="muted">
              Dudas que el asistente no supo responder. Se guardan sin usuario ni negocio, y se borran 90 días después de la última vez que alguien las hizo.
            </p>
            {!preguntas.data && preguntas.loading && <Spinner label="Cargando preguntas..." />}
            <ErrorBox error={preguntas.error} />
            {preguntas.data && !pendientes.length && (
              <EmptyState title="Nada pendiente" message="Aquí aparecerán las dudas sin una lección que las responda." />
            )}
            {pendientes.map((p) => (
              <div key={p.id} className="notif-entry">
                <div className="notif-entry-head">
                  <strong className="leccion-texto">{p.texto}</strong>
                  <span className="notif-entry-time">{p.veces === 1 ? '1 vez' : `${p.veces} veces`} · {date(p.ultimaVez)}</span>
                </div>
                <div className="notif-entry-actions">
                  <Button size="sm" variant="outline" onClick={() => setEditando({ ...VACIA, contenido: `## ${p.texto}\n`, preguntaId: p.id })}>
                    Crear lección
                  </Button>
                  <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => descartar(p.id)}>Descartar</Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'probar' && configuracion && <Probar configuracion={configuracion} />}
      </div>

      {editando && <FormularioLeccion inicial={editando} onGuardar={guardar} onCerrar={() => setEditando(null)} />}

      <Modal open={!!borrando} title="Eliminar lección" onClose={() => !ocupado && setBorrando(null)}>
        <p>
          ¿Eliminar <strong>{borrando?.titulo}</strong>? No se puede deshacer. Si solo quieres que el asistente deje de usarla, retírala.
        </p>
        <div className="form-row">
          <Button variant="ghost" disabled={ocupado} onClick={() => setBorrando(null)}>Cancelar</Button>
          <Button
            variant="danger"
            loading={ocupado}
            onClick={() => ejecutar(async () => {
              try {
                await leccionesApi.remove(borrando.id);
              } finally {
                setBorrando(null);
              }
              await datos.run();
            })}
          >
            Eliminar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
