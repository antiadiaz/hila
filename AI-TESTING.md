# IA semántica local en Hila — beta Transformers.js (sin publicar)

## Probar el modelo real (sin cuenta)
1. Descarga **esta rama**, `beta/transformers-js` (Code → Download ZIP) o clónala. La beta Gemini Nano permanece en su rama independiente.
2. Detén cualquier servidor anterior con Ctrl+C. Descomprime, abre una terminal en la NUEVA carpeta y ejecuta `python3 -m http.server 8765`.
3. Abre en Chrome de escritorio actualizado: http://localhost:8765/tests/preview.html. Verás «Prueba de Transformers.js».
4. Pulsa el icono, acepta la descarga y analiza. La primera descarga incluye pesos cuantizados (118 MB), un tokenizador (17,1 MB), archivos auxiliares y el runtime WebAssembly/JS. Depende de la conexión; el navegador puede conservarlos en caché.
5. Comprueba las conexiones y grupos. Prueba los niveles Amplia / Equilibrada / Estricta (recalculan instantáneamente a partir de los vectores, no descargan el modelo). Edita las tarjetas de ejemplo o añade otras para comprobar diferentes temáticas.
6. Si quieres probar la aplicación completa, abre http://localhost:8765/index.html. El acceso a Firebase requiere que localhost esté autorizado; no se ha cambiado esa configuración.

## Motor y privacidad
- Transformers.js 3.8.1 (versión fija desde jsDelivr) + `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (revisión fija `2c4055b12046f11709e9df2c122e59ffbdc2f900`), pesos q8. Modelo no generativo de 384 dimensiones, multilingüe, licencia Apache-2.0. Inferencia WebAssembly en un worker dedicado con un hilo, sin requerir WebGPU ni SharedArrayBuffer.
- Descarga explícita de archivos estáticos (CDN/Hugging Face) al ejecutar el análisis. Sin claves, registro de IA, servicio de inferencia remoto, telemetría ni costes por consulta. El texto se transmite al worker local solo después de cargar el modelo; no se incluye en ninguna URL ni se envía al Hub. Firebase sigue realizando la sincronización normal de Hila.
- Se incluyen títulos (hasta 100 caracteres) y texto (hasta 320 caracteres) de las primeras 24 tarjetas con contenido. Se excluyen imágenes, notas adheridas, referencias e IDs de cuenta, tablero y tarjetas. El modelo puede truncar texto largo a su límite de tokens.
- El algoritmo compara similitud coseno, descarta conexiones ya creadas, no fuerza relaciones por debajo del umbral y propone como máximo ocho conexiones nuevas y cinco grupos. Agrupación de enlace completo para evitar juntar tarjetas lejanas por una mera cadena de coincidencias. El título del grupo procede de la tarjeta más central; no es un título creado por IA. La similitud NO es una probabilidad de acierto.
- Umbral inicial experimental 0,48, regulable entre 0,35 (amplia) y 0,60 (estricta). Requiere calibración con tableros reales. Solo las conexiones revisadas y aceptadas por la usuaria se guardan mediante el flujo existente; los grupos son sugerencias visuales, no reorganizaciones automáticas.
- Se cancela el worker al cerrar, terminar el análisis o cambiar de tablero. El contenido alterado invalida las sugerencias. Se guardan únicamente los recuentos locales por cuenta/dispositivo, no embeddings ni respuestas.
- Se detectan WebAssembly, Worker y contexto seguro sin iniciar descargas. Esto es **una comprobación preliminar**, no garantiza RAM, rendimiento o soporte de todos los operadores del runtime. Chrome, Safari y dispositivos móviles compatibles deberán comprobarse individualmente. En caso de fallo no hay alternativa remota.

## Seguridad y menores
Esta variante sustituye la Prompt API generativa por una comparación de similitud no generativa y no usa condiciones de Gemini. No publica la función ni introduce recogida de fecha de nacimiento. La casilla autoriza expresamente la descarga/análisis local. Antes de publicar: revisar licencias (modelo original y distribución ONNX, runtime y dependencias), privacidad y menores, comprobar peticiones de red en navegador y considerar alojar localmente los archivos del runtime para evitar la dependencia de CDN; la versión y revisión están fijadas como mitigación inicial. El caché del navegador no es garantía de disponibilidad offline de toda la aplicación.

Documentación:
- https://huggingface.co/docs/transformers.js/v3.8.1/en/pipelines
- https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2
- https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2

## Pruebas
- `node --test tests/hila-ai.test.mjs`: preparación, privacidad, límites, sugerencias de vectores simulados, umbrales, agrupación, entradas inválidas y cancelación del worker.
- `python tests/browser_ai.py`: smoke test con Firebase y worker simulados (requiere Playwright + Chromium y servidor local 8765).
- Pendiente: ejecutar smoke test en navegador disponible, inferencia real con el modelo descargado en Chrome, Safari, PWA e iPad; rendimiento, precisión de las sugerencias, seguridad y privacidad. No se han tocado las cuentas, reglas Firebase ni los datos existentes.
