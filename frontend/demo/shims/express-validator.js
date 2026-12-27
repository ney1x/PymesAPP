/*
 * express-validator en modo demo: cada cadena de validación es un
 * middleware que deja pasar. La validación de negocio que importa vive en
 * los servicios, que sí corren completos.
 */
const chain = () => {
  const mw = function validationChain(_req, _res, next) {
    next();
  };
  const proxy = new Proxy(mw, {
    get(target, prop) {
      if (prop === 'apply' || prop === 'call' || prop === 'bind') return target[prop].bind(target);
      if (typeof prop === 'symbol') return target[prop];
      return () => proxy;
    },
  });
  return proxy;
};
const validationResult = () => ({ isEmpty: () => true, array: () => [] });
module.exports = {
  body: chain,
  param: chain,
  query: chain,
  check: chain,
  header: chain,
  cookie: chain,
  oneOf: () => chain(),
  validationResult,
  matchedData: (req) => ({ ...req.query, ...req.params, ...req.body }),
};
