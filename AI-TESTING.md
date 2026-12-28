# IA local en Hila — beta, no publicada

## Cómo probar el modelo real (sin cuenta)
1. Descarga esta rama de GitHub (Code → Download ZIP) o clónala.
2. Descomprime, abre una terminal en la carpeta y ejecuta `python3 -m http.server 8765`.
3. Abre en Chrome de escritorio actualizado: http://localhost:8765/tests/preview.html
4. Si Chrome permite la Prompt API, aparecerá el icono de destellos. Confirma la prueba para mayores de 18, inicia el análisis y espera el modelo si necesita descarga.
5. Comprueba que se muestran conexiones y grupos y que el botón de añadir conecta solo las tarjetas elegidas. Cancela y repite.
6. Para probar la aplicación completa, abre http://localhost:8765/index.html. El acceso a Firebase requiere que localhost esté autorizado en el proyecto; no se ha cambiado esa configuración. Prueba también una PWA de escritorio y un dispositivo incompatible antes de fusionar la rama.

## Alcance y privacidad
- Prompt API de Chrome (`LanguageModel`), sin claves nuevas, registros adicionales, facturación por consulta ni alternativa remota. Chrome descarga y administra el modelo; el contenido del análisis se procesa en el dispositivo. Hila sigue utilizando la autenticación y sincronización Firebase que ya tenía.
- Solo títulos y texto de las primeras 24 tarjetas con contenido (100 caracteres de título, 320 de cuerpo). Las tarjetas sin texto, imágenes, notas adheridas, referencias e identificadores reales no se incluyen en el prompt.
- Se emplean IDs numéricos temporales y datos de conexiones existentes. La respuesta se ajusta a un esquema JSON y se valida para evitar IDs inventados, duplicados y auto-conexiones. No se ejecuta HTML generado. Se conservan las sugerencias únicamente en memoria y la lógica existente guarda exclusivamente conexiones aceptadas.
- El botón se oculta en dispositivos no compatibles, móviles o contextos inseguros. La confirmación previa es explícita. Los grupos son una propuesta informativa y no cambian la posición ni el color de las tarjetas. El contador de análisis completados está en localStorage por cuenta y dispositivo, sin telemetría.
- Se cancela y se desecha el contexto al cerrar el diálogo o cambiar de tablero; un cambio de contenido invalida las sugerencias.

## Seguridad y menores
Esta rama incluye confirmación 18+ como decisión conservadora para pruebas, NO como afirmación de requisito legal/contractual de la Prompt API. Es una declaración voluntaria, no una verificación de edad. No registrar fechas de nacimiento. No publicar hasta aclarar las condiciones aplicables a Hila y definir un mecanismo de acceso apropiado para menores (o mantener la función deshabilitada para ellos). La Prompt API no es la app Gemini ni la API de Gemini en la nube y no se deben extrapolar sus requisitos de edad. Revisar la política de uso generativo, incluidos los cambios anunciados para el 5 de enero de 2027, y probar respuestas inesperadas.

Documentación oficial:
- https://developer.chrome.com/docs/ai/prompt-api
- https://developer.chrome.com/docs/ai/get-started
- https://developer.chrome.com/docs/ai/inform-users-of-model-download
- https://policies.google.com/terms/generative-ai/use-policy

## Pruebas
- `node --test tests/hila-ai.test.mjs`: pruebas de preparación, límites y validación de resultados.
- `python tests/browser_ai.py`: smoke test de integración con Firebase y Prompt API simuladas; necesita Playwright y Chromium instalado (`CHROMIUM_PATH` opcional), y servidor local en puerto 8765.
- Pendiente: ejecutar el smoke test en navegador disponible, prueba real de inferencia en Chrome y PWA, revisar calidad/contraste y política para menores, verificar reglas de Firestore en el proyecto real. No se han tocado las reglas, cuentas ni los datos existentes.
