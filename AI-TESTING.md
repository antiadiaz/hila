# IA semántica local en Hila — beta Transformers.js (sin publicar)

## Probar el modelo real (sin cuenta)
1. Descarga **esta rama**, `beta/transformers-js` (Code → Download ZIP) o clónala. La beta Gemini Nano permanece en su rama independiente.
2. Detén cualquier servidor anterior con Ctrl+C. Descomprime, abre una terminal en la NUEVA carpeta y ejecuta `python3 -m http.server 8765`.
3. Abre en Chrome de escritorio actualizado: http://localhost:8765/tests/preview.html. Verás «Prueba de Transformers.js · v2».
4. Pulsa el icono. Si el modelo ya está guardado en el mismo origen, no debe pedir autorización otra vez. Si falta, acepta la descarga inicial y analiza. Los pesos cuantizados (118 MB) y tokenizador (17,1 MB) más archivos auxiliares y runtime se guardan cuando el navegador lo permite. Si ya lo descargaste con la beta anterior desde localhost:8765, conserva los datos del sitio.
5. Comprueba las conexiones y grupos. Cada pareja muestra ambos textos y, si existen, palabras en común. Los grupos indican la tarjeta central y no reorganizan el tablero. Prueba Más relaciones / Equilibradas / Solo las más claras (recalculan a partir de los vectores sin descargar). Añade una conexión y cierra el diálogo para ver el hilo en la demo. Edita tarjetas y repite.
6. Si quieres probar la aplicación completa, abre http://localhost:8765/index.html. El acceso a Firebase requiere que localhost esté autorizado; no se ha cambiado esa configuración.

## Motor y privacidad
- Transformers.js 3.8.1 (versión fija desde jsDelivr) + `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (revisión fija `2c4055b12046f11709e9df2c122e59ffbdc2f900`), pesos q8. Modelo no generativo de 384 dimensiones, multilingüe, licencia Apache-2.0. Inferencia WebAssembly en un worker dedicado con un hilo, sin requerir WebGPU ni SharedArrayBuffer.
- Descarga explícita de archivos estáticos (CDN/Hugging Face) al ejecutar el análisis. Sin claves, registro de IA, servicio de inferencia remoto, telemetría ni costes por consulta. El texto se transmite al worker local solo después de cargar el modelo; no se incluye en ninguna URL ni se envía al Hub. Firebase sigue realizando la sincronización normal de Hila.
- Se incluyen títulos (hasta 100 caracteres) y texto (hasta 320 caracteres) de las primeras 24 tarjetas con contenido. Se excluyen imágenes, notas adheridas, referencias e IDs de cuenta, tablero y tarjetas. El modelo puede truncar texto largo a su límite de tokens.
- El algoritmo compara similitud coseno, descarta conexiones ya creadas, no fuerza relaciones por debajo del umbral y propone como máximo ocho conexiones nuevas y cinco grupos. Agrupación de enlace completo para evitar juntar tarjetas lejanas por una mera cadena de coincidencias. El título del grupo procede de la tarjeta más central; no es un título creado por IA. La similitud NO es una probabilidad de acierto.
- Umbral inicial experimental 0,48, regulable entre 0,35 (amplia) y 0,60 (estricta). Requiere calibración con tableros reales. Solo las conexiones revisadas y aceptadas por la usuaria se guardan mediante el flujo existente; los grupos son sugerencias visuales, no reorganizaciones automáticas. Los nombres de grupo usan ideas existentes, no una explicación generada de su tema.
- La caché comprueba las cuatro entradas reales de Cache Storage (incluida la matriz de pesos) en el mismo nombre de caché y URLs que usa Transformers.js. No se basa en una bandera de localStorage. La librería emite progreso de lectura de caché y de descarga por igual: la UI v2 distingue ambos. Si el modelo está guardado, se usa local_files_only y se prohíbe bajar pesos remotamente; se reutilizan los archivos previos. El runtime CDN/WASM puede requerir conexión si el navegador no lo ha conservado. El navegador puede expulsar datos en función de su cuota y política. Se solicita almacenamiento persistente solo tras autorización de descarga, sin impedir el uso si no se concede.
- El extractor se mantiene en un worker inactivo durante tres minutos para evitar reinicialización entre análisis. No conserva textos o embeddings de análisis ya finalizados; se libera al terminar ese plazo, al cambiar de cuenta o al navegar. Cancelar un análisis activo destruye el worker. El contenido alterado invalida las sugerencias. Se guardan únicamente los recuentos locales por cuenta/dispositivo, no embeddings ni respuestas.
- Se detectan WebAssembly, Worker y contexto seguro sin iniciar descargas. Esto es **una comprobación preliminar**, no garantiza RAM, rendimiento o soporte de todos los operadores del runtime. Chrome, Safari y dispositivos móviles compatibles deberán comprobarse individualmente. En caso de fallo no hay alternativa remota.

## Seguridad y menores
Esta variante sustituye la Prompt API generativa por una comparación de similitud no generativa y no usa condiciones de Gemini. No publica la función ni introduce recogida de fecha de nacimiento. La casilla autoriza expresamente la descarga/análisis local. Antes de publicar: revisar licencias (modelo original y distribución ONNX, runtime y dependencias), privacidad y menores, comprobar peticiones de red en navegador y considerar alojar localmente los archivos del runtime para evitar la dependencia de CDN; la versión y revisión están fijadas como mitigación inicial. El caché del navegador no es garantía de disponibilidad offline de toda la aplicación.

Documentación:
- https://huggingface.co/docs/transformers.js/v3.8.1/en/pipelines
- https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2
- https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2

## Pruebas
- `node --test tests/hila-ai.test.mjs`: preparación, privacidad, límites, similitud de vectores simulados, umbrales, agrupación, entradas inválidas, cancelación, verificación de caché, reutilización del worker y modo caché sin descarga; palabras en común verificadas.
- `python tests/browser_ai.py`: smoke test con Firebase y worker simulados (requiere Playwright + Chromium y servidor local 8765).
- Pendiente: ejecutar smoke test en navegador disponible, inferencia real con el modelo descargado en Chrome, Safari, PWA e iPad; rendimiento, precisión de las sugerencias, seguridad y privacidad. No se han tocado las cuentas, reglas Firebase ni los datos existentes.

### Verificación de descarga real
Tras la primera carga, cierra y abre el diálogo y analiza otra vez. El estado debe decir modelo preparado y guardado, no descargar. Recarga la página (mismo http://localhost:8765); debe decir modelo guardado. En DevTools → Application → Cache Storage → transformers-cache se pueden verificar los archivos; en Network se puede comprobar que model_quantized.onnx no se descarga otra vez. El código de Transformers.js 3.8.1 emite eventos download/progress al leer respuestas de caché también; no significan transferencia desde Internet.
