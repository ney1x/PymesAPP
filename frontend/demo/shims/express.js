/*
 * Express mínimo para el modo demo: solo Router() con use/get/post/put/
 * patch/delete y montaje de sub-routers. Suficiente para correr las rutas
 * reales del backend dentro del navegador.
 */
const flatten = (arr) => arr.reduce((acc, x) => acc.concat(Array.isArray(x) ? flatten(x) : [x]), []);

const matchPath = (pattern, path) => {
  const p = pattern.split('/').filter(Boolean);
  const s = path.split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return params;
};

const startsWithSegment = (path, prefix) =>
  !prefix || prefix === '/' || path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

const runFns = (fns, req, res, done) => {
  let j = 0;
  const step = (err) => {
    if (err) return done(err);
    const fn = fns[j++];
    if (!fn) return done();
    try {
      const r = fn(req, res, step);
      if (r && typeof r.catch === 'function') r.catch(step);
    } catch (e) {
      step(e);
    }
    return undefined;
  };
  step();
};

function Router() {
  const layers = [];
  function router(req, res, out) {
    let i = 0;
    const next = (err) => {
      if (err) return out(err);
      const layer = layers[i++];
      if (!layer) return out();
      if (layer.type === 'use') {
        if (!startsWithSegment(req.path, layer.prefix)) return next();
        const savedPath = req.path;
        const savedBase = req.baseUrl || '';
        const prefix = layer.prefix === '/' ? '' : layer.prefix;
        req.path = req.path.slice(prefix.length) || '/';
        req.baseUrl = savedBase + prefix;
        return runFns(layer.fns, req, res, (e) => {
          req.path = savedPath;
          req.baseUrl = savedBase;
          next(e);
        });
      }
      if (layer.method !== req.method) return next();
      const params = matchPath(layer.path, req.path);
      if (!params) return next();
      req.params = params;
      return runFns(layer.fns, req, res, next);
    };
    next();
  }
  router.use = (first, ...rest) => {
    if (typeof first === 'string') layers.push({ type: 'use', prefix: first, fns: flatten(rest) });
    else layers.push({ type: 'use', prefix: '', fns: flatten([first, ...rest]) });
    return router;
  };
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
    router[m] = (path, ...fns) => {
      layers.push({ type: 'route', method: m.toUpperCase(), path, fns: flatten(fns) });
      return router;
    };
  }
  return router;
}

function express() {
  return Router();
}
express.Router = Router;
express.json = () => (_req, _res, next) => next();
module.exports = express;
module.exports.Router = Router;
