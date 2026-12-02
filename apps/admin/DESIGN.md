# DESIGN.md — Consola Administrativa Accesa (`apps/admin`)

## Dirección de Diseño (*Precision Control Room*)

- **Modo de superficie:** *Operate* (consola operativa de control de acceso RFID y monitoreo en vivo). La claridad, la escaneabilidad y la jerarquía por rol prevalecen sobre cualquier adorno decorativo.
- **Idioma de interfaz:** Español para etiquetas, mensajes y guías; identificadores técnicos en inglés únicamente cuando el rol tiene privilegios técnicos.

## Paleta Semántica y Contraste (WCAG AA ≥ 4.5:1)

| Token | Claro (`light`) | Oscuro (`dark`) | Uso |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F3F6FA` | `#0B1120` | Fondo general de trabajo |
| `--bg-sidebar` | `#EBF0F7` | `#0F172A` | Segunda capa neutra para barra lateral |
| `--bg-surface` | `#FFFFFF` | `#131C2E` | Tarjetas, tablas y paneles principales |
| `--bg-surface-elevated` | `#F8FAFC` | `#19253B` | Controles, subpaneles y cabeceras de tabla |
| `--text-primary` | `#0F172A` | `#F1F5F9` | Títulos y datos primarios |
| `--text-secondary` | `#334155` | `#CBD5E1` | Descripciones y etiquetas secundarias |
| `--text-muted` | `#5B6B82` | `#94A3B8` | Metadatos y textos auxiliares |
| `--accent-primary` | `#1D4ED8` | `#60A5FA` | Enlaces, selección activa y focos de teclado |
| `--accent-surface` | `#1D4ED8` | `#2563EB` | Botones primarios y burbujas activas |
| `--accent-on-surface` | `#FFFFFF` | `#FFFFFF` | Texto sobre `--accent-surface` |
| `--status-granted` | `#0D9488` | `#10B981` | Concedido, activo, en línea |
| `--status-denied` | `#BE123C` | `#F43F5E` | Denegado, bloqueado, error |
| `--status-warning` | `#B45309` | `#F59E0B` | Desactualizado, mantenimiento, precaución |

## Tipografía

- **UI / Cuerpo / Encabezados:** `Inter`, `-apple-system`, `BlinkMacSystemFont`, `'Segoe UI'`, `sans-serif` (14 px base, escala fija en `rem`, sin fuentes de exhibición).
- **Código / UID / Tiempos:** `'JetBrains Mono'`, `ui-monospace`, `monospace` con `font-variant-numeric: tabular-nums` únicamente para UIDs RFID, códigos de área/empleado/dispositivo, versiones y marcas temporales.

## Disciplina Visual (`craft-floor.md`)

1. **Sin bordes de un solo lado:** las tarjetas, enlaces activos y elementos de estado usan bordes completos sutiles (`1px solid`) y fondos tintados semánticos en lugar de barras laterales decorativas.
2. **Elevación declarada una sola vez:** los paneles en reposo usan borde de `1px`; las sombras suaves con desplazamiento se reservan para interacción (`hover`) y capas flotantes (modales, popovers, asistente).
3. **Sin información atrapada en `hover`:** los desgloses operativos de KPIs y resúmenes están siempre visibles y escaneables también en pantallas táctiles.
4. **Superficies del navegador integradas:** `::selection`, `caret-color`, barras de desplazamiento y `focus-visible` (2 px sólido) siguen los tokens de la paleta.

## Matriz de Profundidad por Rol (`DetailVisibilityTier`)

| Capacidad / Detalle | Administrador (`full`, 100%) | Auditor (`audit`) | Operador (`operational`) | Monitor (`minimal`) |
| :--- | :---: | :---: | :---: | :---: |
| Panel de control, Bitácora y Croquis en vivo | Sí | Sí | Sí | Sí |
| Catálogos (`Empleados`, `Tarjetas`, `Permisos`, `Dispositivos`) | Sí | Solo lectura | Lectura + escritura operativa | No |
| Administración de `Áreas` y `Controladores ESP32` / Tokens | Sí | No | No | No |
| `Cuentas y roles` | Sí | No | No | No |
| `Ocurrió (lector)` vs `Recibido (servidor)` y desfase | Completo | Completo | Insignia si diferido ≥ 60s | Solo hora del lector |
| UID hexadecimal de tarjetas RFID | Sí | Sí | Sí | No (oculto) |
| Metadatos JSON crudos, `clientEventId`, `deviceEpoch`, `deviceSequence` | **Sí (100%)** | No (traducido) | No (traducido + acción) | No |
| Diagnóstico de hardware/firmware y `uptimeSeconds` | **Sí (100%)** | No | No | No |
