# CV-Destructor

Aplicación web interactiva de visión por computadora y físicas 2D ejecutada 100% en el navegador con **MediaPipe Tasks Vision** (WASM/WebGL) + **Vite + TypeScript**.

## Modos y herramientas

- **Modo Cuarto:** Captura tu entorno limpio y destruye objetos detectados o zonas de la habitación con oclusión en vivo.
- **Modo Escritorio / Web:** Captura tu pantalla/ventana o pega una captura (`Ctrl+V`) para detectar iconos, tarjetas y barra de tareas con físicas reales.
- **Poderes:**
  - **Palma / Puño:** Carga orbe de energía y detona ondas expansivas (1er golpe lanza el bloque intacto, 2do golpe o supercarga lo fragmenta).
  - **Solo índice (Láser):** Traza y parte aplicaciones u objetos en **2 mitades** con bordes incandescentes.
  - **Martillo:** Rompe vidrio templado y estalla el bloque golpeado directo en múltiples fragmentos.
  - **Terremoto / Reparar:** Suelta todos los elementos detectados o restaura la escena.

## Desarrollo local

```bash
npm install
npm run dev
```

Para probar en dispositivos móviles por red local (requiere HTTPS para cámara):

```bash
npm run dev:https
```

## Tests y build de producción

```bash
npm test
npm run build
```
