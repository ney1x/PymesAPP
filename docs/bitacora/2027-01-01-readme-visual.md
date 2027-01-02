# El README no mostraba la aplicación

Rama: `docs/readme-visual`

## Problema

El README explicaba todo con texto: no había ninguna imagen del producto, y para verlo funcionando había que levantar Docker completo. También decía que el backend no tenía `npm test`, y sí lo tiene.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `README.md` | Portada con recorrido animado, capturas por función, cómo probar el demo y diagramas Mermaid. Las secciones técnicas se conservan; las más largas quedan plegadas. |
| `docs/media/` | Nueve capturas, `recorrido.gif` y `recorrido.mp4` (3,7 MB en total). |

## Por qué así

- **Capturas del modo demo.** Usa el frontend y las reglas reales con una tienda ficticia: no expone datos de nadie y se puede repetir. El README aclara en qué se diferencia de la instalación real.
- **GIF y además MP4.** GitHub no reproduce dentro del README un video guardado en el repositorio; el GIF sí se ve. El MP4 queda enlazado para verlo con más calidad.
- **PNG sin reducir colores.** Al reducirlos, el dorado de la marca cambiaba a rojo.

## Pruebas

- Todos los enlaces internos y archivos citados existen; las imágenes y los dos diagramas cargan en una vista previa local. No se ha visto todavía en GitHub.
- `npm run build:demo` funciona en una copia limpia con solo las dependencias de `frontend/`.

## Pendiente

- El asistente sugiere «¿Qué productos están bajos?» y, sin modelo de lenguaje, no la entiende: la expresión de `chat.service.js` reconoce «bajo» pero no «bajos».
- Repetir las capturas cuando cambie el diseño.
