# Guía Detallada de Conexión de Hardware con la API y el Sistema (ESP32 Estándar y ESP32-S3 + RC522)

**Proyecto:** Sistema de Control de Acceso (**Accesa / SCAccess**)  
**Institución:** Universidad Tecnológica de Tijuana (UTT)  
**Hardware cubierto:** **ESP32 Estándar (`ESP-WROOM-32` / DevKit V1 — configuración principal de armado)** y **ESP32-S3 (`DevKitC-1` — referencia original de arquitectura)** con lector RFID **MFRC522 (`RC522`)**.  
**Alcance:** Protección eléctrica anti-daños, ensamblaje paso a paso para ambos modelos, preparación del backend (`/api/v1`) y consola web, firmware completo *offline-first* en C++ adaptable automáticamente por `#ifdef`, protocolo de pruebas y catálogo exhaustivo de solución de problemas.

---

## Tabla de Contenidos

1. [Arquitectura de Integración Hardware–API y Compatibilidad ESP32 / ESP32-S3](#1-arquitectura-de-integración-hardwareapi-y-compatibilidad-esp32--esp32-s3)
2. [Lista de Materiales (BOM) y Protocolo Anti-Quemaduras Eléctricas](#2-lista-de-materiales-bom-y-protocolo-anti-quemaduras-eléctricas)
3. [Conexión Física Paso a Paso (Pinout ESP32 Normal vs ESP32-S3)](#3-conexión-física-paso-a-paso-pinout-esp32-normal-vs-esp32-s3)
4. [Preparación Paso a Paso del Lado de la API y Consola Web](#4-preparación-paso-a-paso-del-lado-de-la-api-y-consola-web)
5. [Contratos Técnicos y Reglas de Negocio para el Firmware](#5-contratos-técnicos-y-reglas-de-negocio-para-el-firmware)
6. [Entorno de Desarrollo y Código Completo Auto-Adaptable (`#ifdef`)](#6-entorno-de-desarrollo-y-código-completo-auto-adaptable-ifdef)
7. [Protocolo de Pruebas Paso a Paso (End-to-End y Offline)](#7-protocolo-de-pruebas-paso-a-paso-end-to-end-y-offline)
8. [Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)](#8-catálogo-exhaustivo-de-posibles-problemas-y-soluciones-troubleshooting)
9. [Lista Rápida de Verificación Pre-Demo / Pre-Producción](#9-lista-rápida-de-verificación-pre-demo--pre-producción)

---

## 1. Arquitectura de Integración Hardware–API y Compatibilidad ESP32 / ESP32-S3

Conforme a [ARCHITECTURE.md](ARCHITECTURE.md) y [ADR-0006](adr/0006-edge-offline-first.md), **únicamente el controlador físico opera bajo un modelo *offline-first***. El diseño de la API (`/api/v1`) es completamente agnóstico al modelo exacto de microcontrolador: tanto un **ESP32 estándar (`ESP-WROOM-32` / `ESP32 DevKit V1` / `NodeMCU-32S`)** como un **ESP32-S3 (`DevKitC-1`)** se comunican mediante exactamente los mismos contratos HTTP/JSON y tokens `Bearer devtok_<id>.<secret>`.

> [!IMPORTANT]
> **Contingencia de laboratorio (reemplazo de ESP32-S3 por ESP32 normal):**  
> **Del lado de la API, Base de Datos, Consola Web y App Móvil NO se requiere cambiar ni una línea de código.** Incluso si ya habías registrado el dispositivo en la consola web como `ESP32-S3`, puedes reutilizar el mismo `deviceCode` y su mismo `DEVICE_TOKEN` (o editar el campo informativo `hardwareModel` a `"ESP32-WROOM-32"`). Lo que **sí cambia de forma crítica** es el **cableado físico (bus SPI)** y el **perfil de compilación**, documentados en las Secciones 3 y 6.

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Consola Web (Admin)
    participant API as Backend API (/api/v1)
    participant DB as Supabase PostgreSQL
    participant Core0 as ESP32 Core 0 (Red/Sync)
    participant Core1 as ESP32 Core 1 (RFID/Puerta)
    participant RFID as Lector RC522 + Cerradura

    Admin->>API: Alta de Área, Empleado, Tarjeta y Permiso
    API->>DB: Guarda registros + incrementa configVersion
    Admin->>API: POST /access-devices + POST /credentials
    API-->>Admin: Token único: devtok_<id>.<secret> (una sola vez)

    loop Sincronización periódica no bloqueante (cada 45 s)
        Core0->>API: GET /api/v1/health (solo si requiere despertar cold start)
        Core0->>API: GET /devices/{deviceCode}/sync (Bearer + If-None-Match)
        alt Cambio en configuración (200 OK)
            API-->>Core0: JSON (areas, employees, credentials, permissions, ETag)
            Core0->>Core1: Escritura atómica en LittleFS (/config.json) + recarga RAM
        else Sin cambios (304 Not Modified)
            API-->>Core0: 304 Not Modified (actualiza lastSeenAt)
        end
    end

    RFID->>Core1: Acerca tarjeta MIFARE 13.56 MHz (UID hex)
    Core1->>Core1: Evalúa caché local (< 35 ms) sin esperar Internet
    alt Acceso concedido (granted / allowed)
        Core1->>RFID: Activa relé (3 s) + LED verde + 1 beep corto
    else Acceso denegado (denied / reasonCode)
        Core1->>RFID: Mantiene cerrado + LED rojo + 3 beeps rápidos
    end
    Core1->>Core0: Encola evento en LittleFS (/events_queue.jsonl)

    loop Subida idempotente de cola (cuando hay Wi-Fi)
        Core0->>API: POST /devices/{deviceCode}/events/sync (lote 1..20)
        API->>DB: INSERT idempotente UNIQUE(device_id, client_event_id)
        API-->>Core0: { accepted: [...], duplicated: [...], rejected: [...] }
        Core0->>Core0: Purga accepted/duplicated; aísla rejected
    end
```

### Comparativa técnica entre ESP32 Estándar y ESP32-S3 en este proyecto

| Característica | **ESP32 Estándar (`ESP-WROOM-32` / DevKit V1)** *(Principal actual)* | **ESP32-S3 (`DevKitC-1`)** *(Referencia ADR)* |
| :--- | :--- | :--- |
| **Procesador** | Dual-Core Xtensa LX6 @ 240 MHz | Dual-Core Xtensa LX7 @ 240 MHz |
| **Memoria SRAM / PSRAM** | 520 KB SRAM (usualmente sin PSRAM; ~160 KB libres con TLS) | 512 KB SRAM + 2/8 MB PSRAM opcional |
| **Memoria Flash (`LittleFS`)** | 4 MB estándar (`~1.5 MB` para `LittleFS`, > 4,000 eventos offline) | 8 MB o 16 MB Flash |
| **Interfaz USB a PC** | Puente externo **`CP2102`** o **`CH340`** (requiere driver en Windows) | USB nativo (`GPIO19/20`) + puente UART externo |
| **Bus SPI Recomendado** | **VSPI** (`SS=5`, `SCK=18`, `MOSI=23`, `MISO=19`) | **FSPI** (`SS=10`, `SCK=12`, `MOSI=11`, `MISO=13`) |
| **Pines Prohibidos Críticos** | **`GPIO 6–11` (Flash interna)**, `GPIO 12` (`VDD_SDIO`), `34–39` (solo entrada) | `GPIO 0, 3, 45, 46` (strapping), `GPIO 26–37` (PSRAM) |
| **Tamaño de lote `POST`** | `20` eventos por lote (protege RAM durante cifrado TLS) | `30`–`50` eventos por lote |

Ambos modelos cuentan con **dos núcleos a 240 MHz**, por lo que el firmware mantiene la misma división FreeRTOS: **Core 1** dedicado en tiempo real al lector RC522 y la cerradura (`< 35 ms`), y **Core 0** dedicado a Wi-Fi, NTP y peticiones HTTP/TLS sin congelar jamás la puerta.

---

## 2. Lista de Materiales (BOM) y Protocolo Anti-Quemaduras Eléctricas

### 2.1 Lista de materiales actualizada

| Componente | Modelo Recomendado | Cant. | Voltaje Operativo | Función en el Sistema |
| :--- | :--- | :---: | :--- | :--- |
| **Microcontrolador** | **`ESP32 DevKit V1` (`ESP-WROOM-32`, 30 o 38 pines)** *(o `ESP32-S3-DevKitC-1`)* | 1 | Lógica **3.3 V** (entrada `5V` por USB **o** `5.0 V` regulados en `VIN`) | Procesamiento dual-core, Wi-Fi 2.4 GHz, pila TLS, almacenamiento `LittleFS` y `NVS`. |
| **Lector RFID** | `MFRC522` (`RC522`) 13.56 MHz | 1 | **3.3 V DC estrictos** (pines SPI tolerantes a 3.3 V) | Lectura del UID de credenciales ISO/IEC 14443A (MIFARE Classic 1K / Ultralight / NTAG). |
| **Credenciales RFID** | Tarjetas o llaveros MIFARE 13.56 MHz | 3+ | Pasivas (RF) | Identificación física de empleados (UID de 4 o 7 bytes). **No usar tarjetas de 125 kHz**. |
| **Módulo de Relé** | Relé de 1 canal **optoacoplado** (5 V con disparo 3.3 V) | 1 | `VCC` 5 V, señal `IN` compatible 3.3 V | Aísla eléctricamente el pin del ESP32 respecto a la etapa de potencia de 12 V. |
| **Cerradura Eléctrica** | Solenoide 12 V DC (*Fail-Secure*) o electroimán | 1 | **12 V DC** (0.5 A – 1.2 A) | Actuador físico de apertura de puerta o maqueta. |
| **Diodo de Protección** | Rectificador **`1N4007`** (obligatorio) | 1 | 1000 V / 1 A | Diodo *flyback* en antiparalelo sobre la cerradura para suprimir picos inductivos. |
| **Indicadores Visuales** | LED Verde + LED Rojo + LED Azul (5 mm) | 3 | ~2.0–3.2 V DC | Verde: `granted`; Rojo: `denied`; Azul: sincronizando / cola offline pendiente. |
| **Resistencias** | 220 Ω o 330 Ω (1/4 W) | 3 | — | Limitación de corriente para proteger los GPIOs del ESP32 (`< 10 mA` por pin). |
| **Indicador Acústico** | Buzzer activo de 3.3 V (`< 20 mA`) | 1 | **3.3 V DC** | Confirmación sonora (`1 beep` = acceso; `3 beeps` = denegado). |
| **Botón Selector / Salida** | Pulsador momentáneo o switch SPST | 1 | 3.3 V (`INPUT_PULLUP` interno) | Alterna sentido `entry` / `exit` para el Croquis de Áreas en vivo. |
| **Reloj RTC (Opcional)** | Módulo `DS3231` I2C con pila `CR2032` | 1 | **3.3 V DC** | Conserva `occurredAt` exacto ante apagón total sin acceso inicial a NTP. |
| **Fuente Principal** | Eliminador regulado 12 V DC @ 2 A – 3 A | 1 | Salida 12 V DC | Alimenta la cerradura y el convertidor reductor Buck. |
| **Regulador Reductor** | Convertidor Buck DC-DC `LM2596` o `MP1584` | 1 | Entrada 12 V -> Salida calibrada a **5.00 V DC** | Alimenta `VCC` del relé y `VIN` del ESP32 (cuando opera sin cable USB). |
| **Capacitores Filtro** | 1× Electrolítico `100 µF` (16 V+) + 1× Cerámico `100 nF` | 2 | — | Desacoplo en `3V3`/`GND` cerca del RC522 y estabilidad ante picos Wi-Fi. |

---

### 2.2 Las 5 reglas de oro para NO quemar tu ESP32 restante

> [!CAUTION]
> **Lee y verifica estos 5 puntos con multímetro antes de energizar tu ESP32 normal por primera vez:**
> 1. **Jamás metas `+12 V` a los rieles de la protoboard:** un solo cable suelto de `12 V` que roce un `GPIO` o el riel de `3.3 V` destruye instantáneamente el chip ESP32. Lleva el cable `+12 V` de la fuente **directamente** al tornillo `COM` del relé y del tornillo `NO` a la cerradura mediante borneras o capuchones aislados, lejos de la protoboard.
> 2. **No conectes alimentación externa en `VIN`/`5V` y el cable USB de la laptop al mismo tiempo:** en muchas placas clon `ESP32 DevKit V1`, el diodo de protección USB (`B5819`) es débil o no aísla bien si el Buck entrega `5.15 V`, provocando retorno de corriente o quemando el regulador `AMS1117-3.3`. **Mientras depures con cable USB conectado a la PC, deja desconectado el cable `OUT+` del Buck hacia `VIN` del ESP32** (el ESP32 se alimentará del USB; el Buck de `5.0 V` puede seguir alimentando `VCC` del módulo de relé compartiendo `GND`). Cuando pases a operación autónoma sin PC, quita el USB y conecta `OUT+` (`5.00 V` medidos) a `VIN`.
> 3. **Calibra el `LM2596` en vacío antes de conectarlo:** los módulos `LM2596` nuevos vienen de fábrica con el tornillo ajustado a **11.5 V – 12 V** a la salida. Si lo conectas sin haber girado antes el potenciómetro (a veces 15–20 vueltas en sentido antihorario) hasta medir **5.00 V**, quemarás el regulador `AMS1117` y el ESP32 en menos de un segundo.
> 4. **Diodo `1N4007` obligatorio en la cerradura:** sin este diodo, al apagarse la cerradura de 12 V la bobina devuelve un latigazo de **-100 V a -200 V** que perfora reguladores y reinicia o quema el microcontrolador. La **franja plateada (cátodo)** va al positivo (`+12 V` del borne `NO`) y el lado sin franja al negativo (`GND`).
> 5. **El pin `3.3V` del RC522 va estrictamente a `3V3`:** jamás a `VIN` ni a `5V`.

---

## 3. Conexión Física Paso a Paso (Pinout ESP32 Normal vs ESP32-S3)

### 3.1 Trampas de pines específicas del ESP32 Normal (`ESP-WROOM-32`)

Si conectas el **ESP32 normal** usando los pines de la guía original del ESP32-S3 (`GPIO 9, 10, 11, 12, 13`), **el ESP32 normal no arrancará**. Respeta estas restricciones del `ESP-WROOM-32`:

- **PROHIBIDOS ABSOLUTOS (`GPIO 6, 7, 8, 9, 10, 11`):** están unidos internamente a los chips de memoria Flash SPI del módulo `WROOM-32` (en placas de 38 pines aparecen etiquetados como `CLK`, `SD0`, `SD1`, `SD2`, `SD3`, `CMD` o `GPIO6..11`). **No conectes absolutamente nada en ellos.**
- **Evitar `GPIO 12` (`MTDI`):** es pin de configuración de voltaje interno de Flash (`VDD_SDIO`). Si el RC522 o un periférico lo pone en `HIGH` durante el encendido, el ESP32 entra en bucle `flash read err, 1000`.
- **Evitar `GPIO 0`, `GPIO 2` y `GPIO 15` para cargas fijas:** son pines de *boot strapping* (`GPIO 2` además suele tener soldado el LED integrado de la placa).
- **Pines solo de entrada (`GPIO 34, 35, 36/VP, 39/VN`):** **no tienen etapa de salida (`OUTPUT`)** ni resistencias `INPUT_PULLUP` internas. No sirven para relé, LEDs, buzzer ni botones sin resistencia externa.
- **Reservados para Monitor Serie (`UART0`):** `GPIO 1` (`TX0`) y `GPIO 3` (`RX0`).

### 3.2 Tabla maestra de conexiones (Columna principal: ESP32 Normal | Referencia: ESP32-S3)

El firmware de la Sección 6 selecciona automáticamente la columna correcta al compilar gracias a `#if defined(CONFIG_IDF_TARGET_ESP32S3)`:

| Módulo / Periférico | Pin en el Módulo | **Pin en ESP32 Normal (`WROOM-32`)** *(Usar este)* | Pin en ESP32-S3 *(Referencia)* | Función / Notas Técnicas |
| :--- | :--- | :---: | :---: | :--- |
| **RFID RC522** | `SDA` (`SS` / `CS`) | **`GPIO 5`** | `GPIO 10` | Selección de esclavo SPI (`VSPI CS0` en ESP32). |
| **RFID RC522** | `SCK` | **`GPIO 18`** | `GPIO 12` | Reloj SPI (`VSPI CLK` en ESP32). |
| **RFID RC522** | `MOSI` | **`GPIO 23`** | `GPIO 11` | Datos Maestro -> Esclavo (`VSPI MOSI`). |
| **RFID RC522** | `MISO` | **`GPIO 19`** | `GPIO 13` | Datos Esclavo -> Maestro (`VSPI MISO`). |
| **RFID RC522** | `IRQ` | *Sin conectar* | *Sin conectar* | No requerido en modo polling. |
| **RFID RC522** | `GND` | **`GND`** | `GND` | Tierra común + capacitor `100 nF` hacia `3V3`. |
| **RFID RC522** | `RST` | **`GPIO 22`** | `GPIO 9` | Reset por hardware del lector RFID. |
| **RFID RC522** | `3.3V` | **`3V3`** | `3V3` | **Estricto 3.3 V DC** (nunca `VIN` ni `5V`). |
| **Módulo Relé** | `IN` (Señal) | **`GPIO 26`** | `GPIO 14` | `GPIO 26` es estable al reset (evita aperturas fantasma). |
| **Módulo Relé** | `VCC` (`DC+`) | **`5.0 V` (Buck `OUT+`)** | `5.0 V` (Buck) | Alimentación de la bobina de 5 V del módulo de relé. |
| **Módulo Relé** | `GND` (`DC-`) | **`GND`** | `GND` | Tierra común unificada. |
| **LED Verde (Acceso)** | Ánodo (`+`) vía 220 Ω | **`GPIO 25`** | `GPIO 15` | Cátodo (`-`) a `GND`. Encendido al conceder acceso. |
| **LED Rojo (Denegado)** | Ánodo (`+`) vía 220 Ω | **`GPIO 33`** | `GPIO 16` | Cátodo (`-`) a `GND`. Encendido al denegar acceso. |
| **LED Azul (Sync/Cola)** | Ánodo (`+`) vía 220 Ω | **`GPIO 32`** | `GPIO 17` | Parpadea al sincronizar; fijo si hay cola offline pendiente. |
| **Buzzer Activo 3.3 V** | Positivo (`+`) | **`GPIO 27`** | `GPIO 21` | Negativo (`-`) a `GND`. Si consume `> 20 mA`, usar `2N2222`. |
| **Selector Entrada/Salida** | Terminal A | **`GPIO 4`** | `GPIO 4` | Terminal B a `GND`. Usa `INPUT_PULLUP` (`HIGH`=`entry`, `LOW`=`exit`). |
| **RTC DS3231 (Opcional)** | `SDA` / `SCL` | **`GPIO 21` / `GPIO 17`** | `GPIO 8` / `GPIO 18` | `VCC` a `3V3`, `GND` a `GND` (`SCL` en `17` deja libre `22` para `RST`). |

### 3.3 Diagrama esquemático de potencia y control (ESP32 Normal `WROOM-32`)

```text
+110/220V AC ---> [ Fuente 12V DC / 2A+ ] -----------------------+--------------------+
                         |                                       |  (FUERA DE         |
                        (+) 12V                                 (+)  PROTOBOARD)      |
                         |                                       |                    |
               [ Buck DC-DC LM2596 ]                     ( Borne COM Relé )           |
               (Calibrado a 5.00V DC)                     [ Módulo Relé ]             |
                         |                               ( Borne NO  Relé )           |
                        (+) 5.00V                                |                    |
            +------------+------------+                          +---------+          |
            | (Solo sin USB)          |                          |         |          |
            v                         v                       (K Franja)  (+)         |
     Pin [VIN / 5V]              Pin [VCC]                    [1N4007]  [Cerradura]   |
   +------------------+        +-------------+                (A Ánodo) [Solenoide]   |
   |  ESP32 Normal    |------->| IN (GPIO26) |                   |      [ 12V DC  ]   |
   |  (ESP-WROOM-32)  |        | GND         |                   +---------+          |
   |                  |        +------+------+                             |          |
   |  3V3     GPIO5  -+---+           |                                   (-)         |
   |  GPIO18  GPIO23  |   |           +-----------------+------------------+----------+
   |  GPIO19  GPIO22  |   |                             |
   +---+--------+-----+   v                             v
       |        +---> [ MFRC522 (RC522) 3.3V ]     [ TIERRA COMÚN (GND UNIFICADO) ]
       +------------> [ LEDs (25,33,32) + Buzzer (27) + Botón (4) ]
```

### 3.4 Procedimiento seguro de ensamblaje en 7 pasos

1. **Ajustar el Buck `LM2596` desconectado de todo:** energiza la fuente de 12 V conectada solo al `IN+`/`IN-` del Buck. Mide `OUT+`/`OUT-` y gira el tornillo del potenciómetro hasta clavar **5.00 V ± 0.05 V**. Desenergiza.
2. **Probar el ESP32 normal solo por USB primero:** conecta únicamente el ESP32 desnudo a la PC por USB, verifica que Windows detecte el puerto `COM` (`CP210x` o `CH340`) y que el regulador `AMS1117` no se caliente. Desconecta el USB.
3. **Cablear el lector RC522 al bus VSPI (`GPIO 5, 18, 23, 19, 22`):** asegúrate de que la tira de pines del RC522 esté soldada. Conecta `3.3V` del RC522 al pin `3V3` del ESP32 y `GND` a `GND`, añadiendo el capacitor de `100 nF` lo más cerca posible del RC522.
4. **Instalar LEDs, resistencias, buzzer y botón:** LED Verde en `GPIO 25`, Rojo en `GPIO 33`, Azul en `GPIO 32` (cada uno con resistencia de 220–330 Ω a `GND`), buzzer en `GPIO 27` y botón/switch en `GPIO 4` a `GND`.
5. **Conectar la señal del relé optoacoplado:** lleva `GPIO 26` a `IN` del módulo de relé, `OUT+` (`5.00 V`) del Buck a `VCC` del relé, y `OUT-` del Buck a `GND` del relé y a `GND` del ESP32. *(Si tu módulo de relé tiene jumper `JD-VCC / VCC`, mantenlo puesto para prueba simple o alimenta `JD-VCC` con `5V` del Buck y `VCC` con `3V3` del ESP32 para aislamiento óptico total).*
6. **Cablear la cerradura de 12 V lejos de la protoboard:** une `+12 V` al tornillo `COM` del relé, `NO` al positivo de la cerradura (*Fail-Secure*), negativo de la cerradura a `GND` de la fuente de 12 V, y atornilla ahí mismo el diodo **`1N4007`** (franja hacia `+12 V`).
7. **Inspección final con multímetro en continuidad y voltaje:** confirma que **no haya corto** entre `3V3` y `GND` ni entre `5V` y `GND`. Para las primeras pruebas con Monitor Serie en PC, **deja el pin `VIN` del ESP32 sin conectar al Buck** (usa solo el USB para alimentar el ESP32).

---

## 4. Preparación Paso a Paso del Lado de la API y Consola Web

El backend (`apps/api`) no requiere ninguna modificación para trabajar con un ESP32 estándar. A continuación se detalla qué preparar en servidor y base de datos.

### 4.1 Configuración del servidor API (`apps/api`)

#### Escenario A: Pruebas en Red Local (LAN con PC de desarrollo)

1. Copia `.env.example` a `.env` en la raíz del monorepo y configura tus credenciales de PostgreSQL/Supabase:

   ```env
   NODE_ENV=development
   PORT=3000
   CORS_ORIGIN=http://localhost:5173
   DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true
   DIRECT_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   SUPABASE_URL=https://<ref>.supabase.co
   SUPABASE_ANON_KEY=<anon-key>
   SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
   ```

   > **Nota sobre `CORS_ORIGIN`:** El middleware `cors` solo restringe navegadores web (`apps/admin`). Las peticiones HTTP desde el ESP32 no envían cabecera `Origin`, por lo que **no son bloqueadas por CORS**.

2. Genera el cliente Prisma y arranca la API:

   ```bash
   npm install
   npm run prisma:generate
   npm run dev
   ```

3. **Obtén la IP LAN real de tu computadora** (el ESP32 **no** puede usar `localhost` ni `127.0.0.1` porque apuntaría a sí mismo):

   ```powershell
   Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Ethernet' } | Select-Object InterfaceAlias, IPAddress
   ```

4. **Permite el puerto TCP `3000` en el Firewall de Windows** (PowerShell como Administrador):

   ```powershell
   New-NetFirewallRule -DisplayName "SCAccess API Dev 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   ```

#### Escenario B: Pruebas contra API Desplegada en Render (`HTTPS`)

- URL Base de producción/QA: `https://scaccess-api.onrender.com/api/v1`.
- En **Render Free**, el contenedor se suspende tras 15 minutos sin actividad (*cold start* de 12 a 30 s). El firmware de esta guía realiza un chequeo inteligente a `/api/v1/health` en el **Core 0** con *timeout* de 35 s solo cuando el enlace está frío, evitando doble *handshake* TLS innecesario en la RAM del ESP32 estándar.

---

### 4.2 Orden estricto de aprovisionamiento de datos (Consola Web o API)

> [!IMPORTANT]
> **Detalle crítico del generador de sincronización (`buildDeviceSyncPayload`):**  
> En `apps/api/src/modules/device-sync/device-sync.service.ts`, la API construye el paquete offline partiendo de las **áreas activas asignadas al dispositivo** y consultando los **permisos vigentes (`revokedAt: null`) de empleados activos (`status: 'active'`)**.  
> Si registras un empleado y su tarjeta RFID pero olvidas otorgarle un permiso en el área del dispositivo, **esa tarjeta NO se incluirá en `GET .../sync`** y el lector responderá `card_unknown`. Sigue estos 6 pasos en orden:

#### Paso 1 — Crear o verificar el Área protegida (`admin`)

Desde la consola web (**Áreas -> Nueva área**) o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/areas \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "code": "LAB_ELECTRONICS",
    "name": "Laboratorio de Electrónica",
    "description": "Acceso principal al laboratorio de hardware RFID",
    "isActive": true,
    "timezone": "America/Tijuana"
  }'
```

Guarda el campo `"id"` devuelto (UUID v4, ej. `b56485d7-1826-435a-b242-701750f87da5`) para `PRIMARY_AREA_ID`.

#### Paso 2 — Dar de alta al Empleado activo (`admin` u `operator`)

Desde **Empleados -> Nuevo empleado** o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/employees \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "employeeCode": "EMP-UTT-101",
    "firstName": "Mariana",
    "lastName": "Salazar",
    "email": "mariana.salazar@utt.edu.mx",
    "department": "Ingeniería",
    "position": "Investigadora IoT",
    "status": "active",
    "createAccount": true
  }'
```

#### Paso 3 — Leer el UID físico de la tarjeta y registrarla (`admin` u `operator`)

Ejecuta primero el **Sketch de Diagnóstico** (Sección 6.2) en tu ESP32 para leer el UID hexadecimal real en el Monitor Serie (ej. `04A1B2C3D4E5F6` o `A1B2C3D4`) y regístralo en **Tarjetas RFID -> Registrar tarjeta** o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/credentials \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "employeeId": "<EMPLOYEE_UUID>",
    "cardUid": "04A1B2C3D4E5F6",
    "label": "Credencial Planta Mariana",
    "status": "active"
  }'
```

- El servidor aplica `normalizeCardUid`: remueve espacios, guiones y dos puntos, convierte a mayúsculas y exige **8 a 32 caracteres hexadecimales con longitud par**.

#### Paso 4 — Otorgar el Permiso de Acceso al Área (`admin` u `operator`)

Desde **Permisos de acceso -> Otorgar permiso** o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/access-permissions \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "employeeId": "<EMPLOYEE_UUID>",
    "areaId": "<AREA_UUID>",
    "validFrom": null,
    "validTo": null,
    "schedule": {
      "days": [1, 2, 3, 4, 5, 6],
      "start": "06:00",
      "end": "22:00"
    }
  }'
```

> Para acceso 24/7 sin restricción horaria, envía `"schedule": null`. Si defines `validTo`, no debe exceder 5 años hacia el futuro.

#### Paso 5 — Registrar (o actualizar) el Controlador ESP32 y asignarle el Área (`admin`)

Aunque la sección de la consola web se llame *Controladores ESP32-S3*, el campo `hardwareModel` del esquema Zod (`optionalNullableText(32)`) acepta libremente `"ESP32-WROOM-32"` o `"ESP32"`:

```bash
curl -X POST http://localhost:3000/api/v1/access-devices \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "deviceCode": "ESP32-LAB-01",
    "name": "Controlador Puerta Laboratorio",
    "location": "Edificio Docencia 2 - Puerta Norte",
    "hardwareModel": "ESP32-WROOM-32",
    "firmwareVersion": "1.1.0",
    "status": "active",
    "areaIds": ["<AREA_UUID>"]
  }'
```

> **Tip si ya habías creado el controlador para el ESP32-S3 dañado:** no necesitas crear otro registro; puedes editar el existente con `PATCH /api/v1/access-devices/<DEVICE_UUID>` enviando `{ "hardwareModel": "ESP32-WROOM-32", "status": "active" }` y seguir usando su mismo `deviceCode` y credencial.

#### Paso 6 — Emitir la Credencial del Dispositivo (`admin`)

```bash
curl -X POST http://localhost:3000/api/v1/access-devices/<DEVICE_UUID>/credentials \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>"
```

Respuesta `201 Created`:

```json
{
  "id": "b3c28a10-91a4-4f88-90c2-112233445566",
  "deviceId": "d4e5f6a7-1234-4abc-89ab-fedcba987654",
  "tokenId": "devtok_1f0c8a92b4e17d33",
  "token": "devtok_1f0c8a92b4e17d33.9f8e7d6c5b4a3928172635445566778899aabbccddeeff001122334455667788",
  "createdAt": "2026-12-02T20:00:00.000Z",
  "expiresAt": null
}
```

> [!IMPORTANT]
> **Guarda el valor de `"token"` inmediatamente.** La base de datos solo almacena el hash SHA-256 del secreto (`secretHash`). Si lo pierdes, emite una nueva credencial y revoca la anterior (`POST /api/v1/access-devices/{id}/credentials/{credentialId}/revoke`).

---

### 4.3 Prueba de humo desde PowerShell antes de conectar el ESP32

```powershell
$API   = "http://localhost:3000/api/v1"          # O "https://scaccess-api.onrender.com/api/v1"
$CODE  = "ESP32-LAB-01"
$TOKEN = "devtok_1f0c8a92b4e17d33.<PEGAR_SECRETO_AQUI>"

# 1. Salud del proceso
Invoke-RestMethod "$API/health"

# 2. Descarga de configuracion offline
$sync = Invoke-RestMethod -Uri "$API/devices/$CODE/sync" -Headers @{ Authorization = "Bearer $TOKEN" }
$sync | ConvertTo-Json -Depth 6

# 3. Subida de evento de prueba idempotente
$body = @{
  deviceId = $CODE
  events = @(
    @{
      clientEventId  = "$CODE-smoke-000001"
      cardUid        = "04DEADBEEF01"
      deviceId       = $CODE
      areaId         = $sync.areas[0].id
      occurredAt     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
      decision       = "denied"
      reasonCode     = "card_unknown"
      deviceEpoch    = "550e8400-e29b-41d4-a716-446655440000"
      deviceSequence = "1"
      metadata       = @{
        direction       = "entry"
        reader          = "RC522"
        hardwareModel   = "ESP32-WROOM-32"
        rssi            = -56
        offline         = $false
        firmwareVersion = "1.1.0"
        configVersion   = $sync.syncVersion
        simulated       = $false
      }
    }
  )
} | ConvertTo-Json -Depth 6

Invoke-RestMethod -Method Post -Uri "$API/devices/$CODE/events/sync" `
  -Headers @{ Authorization = "Bearer $TOKEN" } `
  -ContentType "application/json" `
  -Body $body
```

---

## 5. Contratos Técnicos y Reglas de Negocio para el Firmware

### 5.1 Reglas de formato de campos (Validación Zod en el servidor)

| Campo JSON | Regla Exacta en el Backend (`Zod`) | Ejemplo Válido | Error Común que Causa `400 VALIDATION_ERROR` |
| :--- | :--- | :--- | :--- |
| `Authorization` (Header) | `Bearer <tokenId>.<secret>` con punto separador | `Bearer devtok_1f0c...9f8e` | Enviar solo `tokenId` o sin el prefijo `Bearer `. |
| `deviceId` (URL y Body) | `string` (1–64 chars); debe coincidir con `id` o `deviceCode` del token | `"ESP32-LAB-01"` | Usar el token de otro controlador distinto al de la URL (`403`). |
| `clientEventId` | `string` (1–64 chars), único por dispositivo | `"ESP32-LAB-01-4f8a9c12-000001"` | Reiniciar secuencia en `"1"` sin incluir `deviceEpoch` único. |
| `cardUid` | 8 a 32 hex mayúsculas, **longitud par** | `"04A1B2C3D4E5F6"` | Longitud impar o menor a 4 bytes (`< 8` caracteres). |
| `areaId` | **UUID v4** obligatorio (`z.uuid()`) | `"b56485d7-1826-435a-b242-701750f87da5"` | Enviar el código corto `"LAB_ELECTRONICS"` en lugar del UUID. |
| `occurredAt` | ISO 8601 UTC con sufijo `Z` u offset (`z.iso.datetime({ offset: true })`) | `"2026-12-02T06:30:15.120Z"` | Omitir la `Z` final (`"2026-12-02T06:30:15"` falla validación). |
| `deviceEpoch` | **UUID válido** opcional (`z.uuid().optional()`) | `"4f8a9c12-7c2b-4d91-9a10-001122334455"` | Enviar un texto arbitrario como `"boot-1"` (no es UUID -> error `400`). |
| `deviceSequence` | **String numérico** de 1 a 19 dígitos (`/^\d{1,19}$/`) | `"42"` | Enviarlo como entero JSON sin comillas (`42` en vez de `"42"` -> error `400`). |
| `events` (Array) | Mínimo `1`, máximo `500` eventos; cuerpo HTTP total `<= 1 MB` | Lotes de `20` eventos en ESP32 normal | Enviar `events: []` vacío (`400`) o agotar la RAM del ESP32 con lotes enormes. |

### 5.2 Matriz obligatoria de coherencia `(decision, reasonCode)`

La función `isDecisionReasonCoherent` del servidor evalúa cada evento del lote de forma independiente:

- `decision == "granted"` **solo** admite `reasonCode == "allowed"` y exige que la tarjeta exista en PostgreSQL.
- `decision == "denied"` exige cualquier otro `reasonCode` distinto de `"allowed"`.

| Orden | Condición Evaluada en Memoria Local | `decision` | `reasonCode` | Acción Física |
| :---: | :--- | :---: | :--- | :--- |
| **1** | Error de lectura SPI/CRC o sin `areaId` configurada | `denied` | `device_error` | Cerrado + LED Rojo (3 beeps) |
| **2** | El `PRIMARY_AREA_ID` no figura entre las `areas[]` activas del payload | `denied` | `area_not_allowed` | Cerrado + LED Rojo (3 beeps) |
| **3** | El `cardUid` no existe en `credentials[]` | `denied` | `card_unknown` | Cerrado + LED Rojo (3 beeps) |
| **4** | `credential.status == "blocked"` | `denied` | `card_blocked` | Cerrado + LED Rojo (3 beeps) |
| **5** | `credential.status == "lost"` | `denied` | `card_lost` | Cerrado + LED Rojo (3 beeps) |
| **6** | `credential.status == "retired"` | `denied` | `card_retired` | Cerrado + LED Rojo (3 beeps) |
| **7** | El `employee` asociado no está en `employees[]` o `status != "active"` | `denied` | `employee_inactive` | Cerrado + LED Rojo (3 beeps) |
| **8** | No hay ningún registro en `permissions[]` para `(employeeId, areaId)` | `denied` | `permission_missing` | Cerrado + LED Rojo (3 beeps) |
| **9** | `validTo != null` y `now >= validTo` | `denied` | `permission_expired` | Cerrado + LED Rojo (3 beeps) |
| **10** | (`validFrom != null` y `now < validFrom`) o fuera de `schedule` horario | `denied` | `permission_outside_schedule` | Cerrado + LED Rojo (3 beeps) |
| **11** | **Todas las validaciones anteriores aprobadas** | **`granted`** | **`allowed`** | **Abre relé (3 s) + LED Verde (1 beep)** |

### 5.3 Metadatos enriquecidos compatibles con la Consola Web y el Croquis en Vivo

El intérprete de la consola (`apps/admin/src/lib/assistant/metadataInterpreter.ts` y `AreasFloorPlan.tsx`) procesa automáticamente:

- `"direction"`: `"entry"` o `"exit"` — **requerido** para actualizar la ocupación en tiempo real del **Croquis de Áreas**.
- `"reader"`: `"RC522"` y `"protocol"`: `"ISO14443A"`.
- `"hardwareModel"`: `"ESP32-WROOM-32"` (o `"ESP32-S3"`).
- `"rssi"`: intensidad Wi-Fi en `dBm` (`WiFi.RSSI()`).
- `"offline"`: `true` / `false` indicando si se validó sin Internet.
- `"firmwareVersion"` y `"configVersion"`: trazabilidad exacta de versión de código y catálogo local.
- `"simulated"`: `false` y `"latencyMs"`: milisegundos de evaluación local.

---

## 6. Entorno de Desarrollo y Código Completo Auto-Adaptable (`#ifdef`)

El código de esta sección detecta automáticamente en tiempo de compilación si la tarjeta seleccionada es un **ESP32 normal (`ESP-WROOM-32` / `esp32dev`)** o un **ESP32-S3 (`esp32-s3-devkitc-1`)** mediante la macro oficial `CONFIG_IDF_TARGET_ESP32S3` del SDK de Espressif.

### 6.1 Configuración del entorno de compilación

#### Opción A: PlatformIO (`platformio.ini`) — Recomendado

Estructura de carpetas del proyecto embebido:

```text
scaccess-firmware/
├── platformio.ini
├── include/
│   └── config.h
└── src/
    └── main.cpp
```

Contenido de `platformio.ini` (**preconfigurado por defecto para tu ESP32 normal** en `default_envs = esp32dev`):

```ini
[platformio]
; Compila y sube por defecto para el ESP32 normal (ESP-WROOM-32 / DevKit V1)
default_envs = esp32dev

[common]
platform = espressif32 @ ^6.9.0
framework = arduino
monitor_speed = 115200
board_build.filesystem = littlefs
lib_deps =
  miguelbalboa/MFRC522 @ ^1.4.11
  bblanchon/ArduinoJson @ ^7.2.1

; ============================================================================
; ENTORNO PRINCIPAL: ESP32 NORMAL (ESP-WROOM-32 / DOIT ESP32 DEVKIT V1)
; ============================================================================
[env:esp32dev]
platform = ${common.platform}
board = esp32dev
framework = ${common.framework}
monitor_speed = ${common.monitor_speed}
upload_speed = 460800
board_build.filesystem = ${common.board_build.filesystem}
build_flags =
  -DCORE_DEBUG_LEVEL=1
lib_deps = ${common.lib_deps}

; ============================================================================
; ENTORNO DE REFERENCIA: ESP32-S3 (DevKitC-1)
; Para usarlo en el futuro: pio run -e esp32-s3-devkitc-1 -t upload
; ============================================================================
[env:esp32-s3-devkitc-1]
platform = ${common.platform}
board = esp32-s3-devkitc-1
framework = ${common.framework}
monitor_speed = ${common.monitor_speed}
board_build.filesystem = ${common.board_build.filesystem}
build_flags =
  -DARDUINO_USB_MODE=1
  -DARDUINO_USB_CDC_ON_BOOT=1
  -DCORE_DEBUG_LEVEL=1
lib_deps = ${common.lib_deps}
```

#### Opción B: Arduino IDE 2.x (con ESP32 Normal)

1. **Instala el driver USB-Serie en Windows** según el chip negro cercano al conector USB de tu ESP32 normal:
   - Si dice **`CP2102` (cuadrado):** instala *Silicon Labs CP210x Universal Windows Driver*.
   - Si dice **`CH340C` / `CH340G` / `CH9102` (rectangular):** instala el driver *WCH CH341SER*.
2. En **Archivo -> Preferencias -> URLs adicionales de gestor de tarjetas**, agrega:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. En **Gestor de tarjetas**, instala **esp32 by Espressif Systems**.
4. Selecciona en **Herramientas -> Placa**: **`ESP32 Dev Module`** (o `DOIT ESP32 DEVKIT V1`) y configura:
   - **Upload Speed:** `460800` (o `115200` si el cable micro-USB es largo).
   - **Flash Frequency:** `80MHz`.
   - **Partition Scheme:** `Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)` (compatible con `LittleFS`).
5. En **Gestor de bibliotecas**, instala **MFRC522** (`>= 1.4.11`) y **ArduinoJson** (`>= 7.2.1`, **v7 obligatorio**).
6. **Nota al subir código en ESP32 normal:** si la consola se queda en `Connecting........_____`, mantén presionado el botón **`BOOT`** de la placa durante 2 segundos hasta que empiece `Writing at 0x00010000...` y suéltalo.

---

### 6.2 Etapa 1 — Sketch de Diagnóstico Eléctrico y Escáner de UID (`#ifdef` Dual)

Carga este sketch **primero** (conectando el ESP32 solo por USB y sin la fuente de 12 V si quieres validar el RC522 y los LEDs sin riesgo) para confirmar comunicación SPI y obtener el `cardUid` exacto de tus tarjetas MIFARE:

```cpp
#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>

// Seleccion automatica de pines segun el chip destino
#if defined(CONFIG_IDF_TARGET_ESP32S3)
  constexpr const char* TARGET_NAME = "ESP32-S3 (FSPI)";
  constexpr uint8_t PIN_RFID_SS   = 10;
  constexpr uint8_t PIN_RFID_RST  = 9;
  constexpr uint8_t PIN_SPI_SCK   = 12;
  constexpr uint8_t PIN_SPI_MOSI  = 11;
  constexpr uint8_t PIN_SPI_MISO  = 13;
  constexpr uint8_t PIN_RELAY     = 14;
  constexpr uint8_t PIN_LED_GREEN = 15;
  constexpr uint8_t PIN_LED_RED   = 16;
  constexpr uint8_t PIN_LED_BLUE  = 17;
  constexpr uint8_t PIN_BUZZER    = 21;
#else
  // ESP32 Normal (ESP-WROOM-32 / DevKit V1) — Bus VSPI seguro
  constexpr const char* TARGET_NAME = "ESP32-WROOM-32 (VSPI)";
  constexpr uint8_t PIN_RFID_SS   = 5;
  constexpr uint8_t PIN_RFID_RST  = 22;
  constexpr uint8_t PIN_SPI_SCK   = 18;
  constexpr uint8_t PIN_SPI_MOSI  = 23;
  constexpr uint8_t PIN_SPI_MISO  = 19;
  constexpr uint8_t PIN_RELAY     = 26;
  constexpr uint8_t PIN_LED_GREEN = 25;
  constexpr uint8_t PIN_LED_RED   = 33;
  constexpr uint8_t PIN_LED_BLUE  = 32;
  constexpr uint8_t PIN_BUZZER    = 27;
#endif

constexpr uint8_t PIN_DIR_BTN    = 4;
constexpr bool RELAY_ACTIVE_HIGH = true; // Cambiar a false si tu rele activa con LOW

MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);

void setRelay(bool openDoor) {
  const uint8_t level = (openDoor == RELAY_ACTIVE_HIGH) ? HIGH : LOW;
  digitalWrite(PIN_RELAY, level);
}

void beep(uint16_t durationMs, uint8_t count = 1) {
  for (uint8_t i = 0; i < count; i++) {
    digitalWrite(PIN_BUZZER, HIGH);
    delay(durationMs);
    digitalWrite(PIN_BUZZER, LOW);
    if (i + 1 < count) delay(90);
  }
}

void setup() {
  Serial.begin(115200);
  delay(1200);
  Serial.printf("\n=== DIAGNOSTICO ACCESA [%s] ===\n", TARGET_NAME);
  Serial.printf("Pines SPI -> SS:%u SCK:%u MOSI:%u MISO:%u RST:%u | Rele:%u\n",
                PIN_RFID_SS, PIN_SPI_SCK, PIN_SPI_MOSI, PIN_SPI_MISO, PIN_RFID_RST, PIN_RELAY);

  pinMode(PIN_RELAY, OUTPUT);
  setRelay(false);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_LED_BLUE, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_DIR_BTN, INPUT_PULLUP);

  // Autoprueba de actuadores
  Serial.println("[1/3] Probando LEDs, buzzer y pulso breve de rele...");
  digitalWrite(PIN_LED_GREEN, HIGH); delay(250); digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_RED, HIGH);   delay(250); digitalWrite(PIN_LED_RED, LOW);
  digitalWrite(PIN_LED_BLUE, HIGH);  delay(250); digitalWrite(PIN_LED_BLUE, LOW);
  beep(80, 2);
  setRelay(true); delay(400); setRelay(false);

  // Inicializacion del bus SPI correspondiente
  Serial.println("[2/3] Inicializando bus SPI y lector MFRC522...");
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  delay(50);

  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  Serial.printf("[3/3] Registro VersionReg MFRC522: 0x%02X\n", version);

  if (version == 0x00 || version == 0xFF) {
    Serial.println("[ERROR CRITICO] Sin respuesta SPI del RC522 (0x00/0xFF).");
    Serial.println(" -> Revisa soldaduras, 3.3V exactos, GND comun y cableado de la Tabla 3.2.");
    digitalWrite(PIN_LED_RED, HIGH);
  } else {
    Serial.println("[OK] Lector RC522 operativo. Acerca tarjetas MIFARE 13.56 MHz...");
    digitalWrite(PIN_LED_BLUE, HIGH);
  }
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(20);
    return;
  }

  char normalizedUid[33] = {0};
  for (byte i = 0; i < rfid.uid.size && i < 16; i++) {
    snprintf(&normalizedUid[i * 2], 3, "%02X", rfid.uid.uidByte[i]);
  }

  const char* direction = (digitalRead(PIN_DIR_BTN) == LOW) ? "exit" : "entry";
  Serial.printf("Tarjeta detectada -> cardUid: %s (%u bytes) | sentido: %s\n",
                normalizedUid, rfid.uid.size, direction);

  digitalWrite(PIN_LED_GREEN, HIGH);
  beep(70, 1);
  delay(250);
  digitalWrite(PIN_LED_GREEN, LOW);

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  delay(800);
}
```

---

### 6.3 Etapa 2 — Firmware Completo Offline-First (`include/config.h` y `src/main.cpp`)

#### Archivo `include/config.h`

```cpp
#pragma once
#include <Arduino.h>

// ============================================================================
// 1. RED WI-FI (BANDA 2.4 GHz OBLIGATORIA; NI ESP32 NI ESP32-S3 SOPORTAN 5 GHz)
// ============================================================================
constexpr const char* WIFI_SSID     = "TU_RED_WIFI_24GHZ";
constexpr const char* WIFI_PASSWORD = "TU_PASSWORD_WIFI";

// ============================================================================
// 2. ENDPOINT DE LA API Y CREDENCIAL DEL DISPOSITIVO
// ============================================================================
// En LAN local usa HTTP con la IPv4 de tu PC (NUNCA localhost):
//   "http://192.168.1.50:3000/api/v1"
// En Render usa HTTPS (sin barra diagonal final):
//   "https://scaccess-api.onrender.com/api/v1"
constexpr const char* API_BASE_URL  = "https://scaccess-api.onrender.com/api/v1";

// En prototipo HTTPS dejar TLS_INSECURE = true; en produccion fijar ROOT_CA_PEM
constexpr bool TLS_INSECURE         = true;
constexpr const char* ROOT_CA_PEM   = "";

// Identificador exacto registrado en POST /api/v1/access-devices
constexpr const char* DEVICE_CODE   = "ESP32-LAB-01";

// Token completo (<tokenId>.<secret>) emitido para este controlador
constexpr const char* DEVICE_TOKEN  = "devtok_REEMPLAZAR_ID.REEMPLAZAR_SECRETO_64_HEX";

// UUID v4 del area fisica asignada a esta puerta/lector
constexpr const char* PRIMARY_AREA_ID = "b56485d7-1826-435a-b242-701750f87da5";

// Version de firmware reportada en metadata
constexpr const char* FIRMWARE_VERSION = "1.1.0";

// ============================================================================
// 3. ZONA HORARIA Y SERVIDORES NTP
// ============================================================================
constexpr const char* POSIX_TIMEZONE = "PST8PDT,M3.2.0,M11.1.0"; // America/Tijuana
constexpr const char* NTP_SERVER_1   = "pool.ntp.org";
constexpr const char* NTP_SERVER_2   = "time.nist.gov";

// ============================================================================
// 4. SELECCION AUTOMATICA DE PINOUT Y LOTE SEGUN CHIP (ESP32 NORMAL vs ESP32-S3)
// ============================================================================
#if defined(CONFIG_IDF_TARGET_ESP32S3)
  constexpr const char* HARDWARE_MODEL     = "ESP32-S3";
  constexpr uint8_t PIN_RFID_SS            = 10;
  constexpr uint8_t PIN_RFID_RST           = 9;
  constexpr uint8_t PIN_SPI_SCK            = 12;
  constexpr uint8_t PIN_SPI_MOSI           = 11;
  constexpr uint8_t PIN_SPI_MISO           = 13;
  constexpr uint8_t PIN_RELAY              = 14;
  constexpr uint8_t PIN_LED_GREEN          = 15;
  constexpr uint8_t PIN_LED_RED            = 16;
  constexpr uint8_t PIN_LED_BLUE           = 17;
  constexpr uint8_t PIN_BUZZER             = 21;
  constexpr size_t  MAX_EVENTS_PER_BATCH   = 30;
#else
  // ESP32 Estandar (ESP-WROOM-32 / DevKit V1) — Bus VSPI seguro (evita GPIO 6..12)
  constexpr const char* HARDWARE_MODEL     = "ESP32-WROOM-32";
  constexpr uint8_t PIN_RFID_SS            = 5;
  constexpr uint8_t PIN_RFID_RST           = 22;
  constexpr uint8_t PIN_SPI_SCK            = 18;
  constexpr uint8_t PIN_SPI_MOSI           = 23;
  constexpr uint8_t PIN_SPI_MISO           = 19;
  constexpr uint8_t PIN_RELAY              = 26;
  constexpr uint8_t PIN_LED_GREEN          = 25;
  constexpr uint8_t PIN_LED_RED            = 33;
  constexpr uint8_t PIN_LED_BLUE           = 32;
  constexpr uint8_t PIN_BUZZER             = 27;
  constexpr size_t  MAX_EVENTS_PER_BATCH   = 20; // Conservador para 520 KB SRAM sin PSRAM
#endif

constexpr uint8_t PIN_DIRECTION_BTN        = 4;    // HIGH = "entry", LOW = "exit"
constexpr bool    RELAY_ACTIVE_HIGH        = true; // false si el modulo rele activa en LOW

// ============================================================================
// 5. TEMPORIZACION OPERATIVA
// ============================================================================
constexpr uint32_t DOOR_UNLOCK_MS          = 3000;   // Apertura de cerradura (3 s)
constexpr uint32_t CARD_COOLDOWN_MS        = 2500;   // Antirrebote por UID
constexpr uint32_t SYNC_INTERVAL_MS        = 45000;  // Descarga GET /sync cada 45 s
constexpr uint32_t EVENT_FLUSH_INTERVAL_MS = 10000;  // Revision de cola cada 10 s
constexpr uint32_t HTTP_TIMEOUT_MS         = 35000;  // Soporta cold start de Render (~30 s)
constexpr uint32_t WARM_API_WINDOW_MS      = 600000; // Omite pre-ping /health si respondio < 10m
constexpr uint32_t RFID_WATCHDOG_MS        = 60000;  // Re-inicializa RC522 cada 60 s ante EMI
```

#### Archivo `src/main.cpp`

```cpp
#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <time.h>
#include <sys/time.h>
#include <vector>
#include "config.h"

// ============================================================================
// ESTRUCTURAS DE CACHE EN RAM (SINCRONIZADAS DESDE /config.json)
// ============================================================================
struct CachedArea {
  String id;
  String code;
  String timezone;
};

struct CachedEmployee {
  String id;
  String status; // "active" | "inactive" | "suspended"
};

struct CachedCredential {
  String id;
  String employeeId;
  String cardUid;
  String status; // "active" | "blocked" | "lost" | "retired"
};

struct CachedPermission {
  String employeeId;
  String areaId;
  time_t validFromEpoch; // 0 si es null
  time_t validToEpoch;   // 0 si es null
  bool   hasSchedule;
  uint8_t daysMask;      // Bitmask domingo(bit0)..sabado(bit6); 0x7F = todos
  int16_t startMinutes;  // Minutos desde 00:00, -1 si no aplica
  int16_t endMinutes;    // Minutos desde 00:00, -1 si no aplica
};

struct EvaluationResult {
  const char* decision;   // "granted" | "denied"
  const char* reasonCode; // Enum exacto de AccessReason (@scaccess/shared)
};

// ============================================================================
// OBJETOS GLOBALES Y SINCRONIZACION ENTRE NUCLEOS (CORE 0 <-> CORE 1)
// ============================================================================
MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);
Preferences prefs;

SemaphoreHandle_t cacheMutex = nullptr;
SemaphoreHandle_t fsMutex    = nullptr;

std::vector<CachedArea>       gAreas;
std::vector<CachedEmployee>   gEmployees;
std::vector<CachedCredential> gCredentials;
std::vector<CachedPermission> gPermissions;
String   gSyncVersion        = "0";
String   gDeviceEpoch        = "";
bool     gClockSynced        = false;
uint32_t gLastApiSuccessMs   = 0;
volatile size_t gPendingEventsCount = 0;

// Variables de tiempo real en Core 1
bool     gDoorUnlocked      = false;
uint32_t gDoorUnlockStartMs = 0;
uint32_t gLedOffAtMs        = 0;
String   gLastCardUid       = "";
uint32_t gLastCardReadMs    = 0;
uint32_t gLastRfidReinitMs  = 0;

constexpr const char* PATH_CONFIG   = "/config.json";
constexpr const char* PATH_TEMP_CFG = "/config.tmp";
constexpr const char* PATH_QUEUE    = "/events_queue.jsonl";
constexpr const char* PATH_TEMP_Q   = "/events_queue.tmp";
constexpr const char* PATH_REJECTED = "/events_rejected.jsonl";

// ============================================================================
// UTILIDADES DE HARDWARE, TIEMPO Y UUID v4
// ============================================================================
void setRelayState(bool unlockDoor) {
  const uint8_t pinLevel = (unlockDoor == RELAY_ACTIVE_HIGH) ? HIGH : LOW;
  digitalWrite(PIN_RELAY, pinLevel);
  gDoorUnlocked = unlockDoor;
  if (unlockDoor) {
    gDoorUnlockStartMs = millis();
  }
}

void playBuzzerPattern(bool granted) {
  if (granted) {
    digitalWrite(PIN_BUZZER, HIGH);
    delay(85);
    digitalWrite(PIN_BUZZER, LOW);
  } else {
    for (uint8_t i = 0; i < 3; i++) {
      digitalWrite(PIN_BUZZER, HIGH);
      delay(55);
      digitalWrite(PIN_BUZZER, LOW);
      if (i < 2) delay(55);
    }
  }
}

// Genera un UUID v4 RFC 4122 estricto requerido por z.uuid() en el backend
String generateUuidV4() {
  uint8_t b[16];
  for (size_t i = 0; i < 16; i += 4) {
    uint32_t r = esp_random();
    b[i]     = (r >> 24) & 0xFF;
    b[i + 1] = (r >> 16) & 0xFF;
    b[i + 2] = (r >> 8) & 0xFF;
    b[i + 3] = r & 0xFF;
  }
  b[6] = (b[6] & 0x0F) | 0x40; // Version 4
  b[8] = (b[8] & 0x3F) | 0x80; // Variante RFC 4122

  char out[37];
  snprintf(out, sizeof(out),
           "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
           b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
  return String(out);
}

int64_t daysFromCivilUtc(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097LL + static_cast<int64_t>(doe) - 719468LL;
}

time_t parseIso8601Utc(const char* iso) {
  if (!iso || strlen(iso) < 19) return 0;
  int year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  if (sscanf(iso, "%4d-%2d-%2dT%2d:%2d:%2d",
             &year, &month, &day, &hour, &minute, &second) != 6) {
    return 0;
  }
  const int64_t days = daysFromCivilUtc(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
  return static_cast<time_t>(days * 86400LL + hour * 3600LL + minute * 60LL + second);
}

int16_t parseHhMmToMinutes(const char* hhmm) {
  if (!hhmm || strlen(hhmm) < 5) return -1;
  int hh = 0, mm = 0;
  if (sscanf(hhmm, "%2d:%2d", &hh, &mm) != 2) return -1;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return -1;
  return static_cast<int16_t>(hh * 60 + mm);
}

String getUtcIsoTimestamp() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  time_t nowSec = tv.tv_sec;
  uint32_t ms   = static_cast<uint32_t>(tv.tv_usec / 1000);

  if (nowSec < 1700000000) {
    const uint64_t savedEpoch = prefs.getULong64("lastEpoch", 1735689600ULL);
    nowSec = static_cast<time_t>(savedEpoch + (millis() / 1000ULL));
    ms = millis() % 1000;
  }

  struct tm utcTm;
  gmtime_r(&nowSec, &utcTm);
  char buf[32];
  snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d.%03uZ",
           utcTm.tm_year + 1900, utcTm.tm_mon + 1, utcTm.tm_mday,
           utcTm.tm_hour, utcTm.tm_min, utcTm.tm_sec, ms);
  return String(buf);
}

// ============================================================================
// CARGA ATOMICA DE CONFIGURACION DESDE LITTLEFS A RAM
// ============================================================================
bool loadConfigFromLittleFS() {
  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(5000)) != pdTRUE) return false;

  if (!LittleFS.exists(PATH_CONFIG)) {
    xSemaphoreGive(fsMutex);
    Serial.println("[CACHE] Sin /config.json local aun. Esperando primera sincronizacion.");
    return false;
  }

  File file = LittleFS.open(PATH_CONFIG, "r");
  if (!file) {
    xSemaphoreGive(fsMutex);
    return false;
  }

  JsonDocument doc;
  const DeserializationError err = deserializeJson(doc, file);
  file.close();
  xSemaphoreGive(fsMutex);

  if (err) {
    Serial.printf("[CACHE] Error leyendo /config.json: %s\n", err.c_str());
    return false;
  }

  std::vector<CachedArea> areas;
  for (JsonObject item : doc["areas"].as<JsonArray>()) {
    areas.push_back({
      item["id"] | "",
      item["code"] | "",
      item["timezone"] | "America/Tijuana"
    });
  }

  std::vector<CachedEmployee> employees;
  for (JsonObject item : doc["employees"].as<JsonArray>()) {
    employees.push_back({
      item["id"] | "",
      item["status"] | "inactive"
    });
  }

  std::vector<CachedCredential> credentials;
  for (JsonObject item : doc["credentials"].as<JsonArray>()) {
    credentials.push_back({
      item["id"] | "",
      item["employeeId"] | "",
      item["cardUid"] | "",
      item["status"] | "blocked"
    });
  }

  std::vector<CachedPermission> permissions;
  for (JsonObject item : doc["permissions"].as<JsonArray>()) {
    CachedPermission perm;
    perm.employeeId     = item["employeeId"] | "";
    perm.areaId         = item["areaId"] | "";
    perm.validFromEpoch = item["validFrom"].isNull() ? 0 : parseIso8601Utc(item["validFrom"]);
    perm.validToEpoch   = item["validTo"].isNull() ? 0 : parseIso8601Utc(item["validTo"]);
    perm.hasSchedule    = false;
    perm.daysMask       = 0x7F;
    perm.startMinutes   = -1;
    perm.endMinutes     = -1;

    if (item["schedule"].is<JsonObject>()) {
      JsonObject sched = item["schedule"].as<JsonObject>();
      perm.hasSchedule  = true;
      perm.startMinutes = parseHhMmToMinutes(sched["start"] | "");
      perm.endMinutes   = parseHhMmToMinutes(sched["end"] | "");
      if (sched["days"].is<JsonArray>()) {
        perm.daysMask = 0;
        for (int dayNum : sched["days"].as<JsonArray>()) {
          const uint8_t normalizedDay = static_cast<uint8_t>(dayNum % 7);
          perm.daysMask |= (1U << normalizedDay);
        }
      }
    }
    permissions.push_back(perm);
  }

  const String newSyncVersion = doc["syncVersion"] | "0";

  if (xSemaphoreTake(cacheMutex, pdMS_TO_TICKS(2000)) == pdTRUE) {
    gAreas       = std::move(areas);
    gEmployees   = std::move(employees);
    gCredentials = std::move(credentials);
    gPermissions = std::move(permissions);
    gSyncVersion = newSyncVersion;
    xSemaphoreGive(cacheMutex);
  }

  Serial.printf("[CACHE] Activa syncVersion=%s | areas=%u | empleados=%u | tarjetas=%u | permisos=%u | heap=%u\n",
                newSyncVersion.c_str(),
                static_cast<unsigned>(gAreas.size()),
                static_cast<unsigned>(gEmployees.size()),
                static_cast<unsigned>(gCredentials.size()),
                static_cast<unsigned>(gPermissions.size()),
                static_cast<unsigned>(ESP.getFreeHeap()));
  return true;
}

// ============================================================================
// MOTOR DE VALIDACION OFFLINE-FIRST (COHERENTE CON device-sync.schemas.ts)
// ============================================================================
EvaluationResult evaluateCardOffline(const String& cardUid) {
  if (strlen(PRIMARY_AREA_ID) == 0) {
    return {"denied", "device_error"};
  }

  if (xSemaphoreTake(cacheMutex, pdMS_TO_TICKS(250)) != pdTRUE) {
    return {"denied", "device_error"};
  }

  bool areaAssigned = false;
  for (const auto& area : gAreas) {
    if (area.id == PRIMARY_AREA_ID) {
      areaAssigned = true;
      break;
    }
  }
  if (!areaAssigned) {
    xSemaphoreGive(cacheMutex);
    return {"denied", "area_not_allowed"};
  }

  const CachedCredential* foundCred = nullptr;
  for (const auto& cred : gCredentials) {
    if (cred.cardUid == cardUid) {
      foundCred = &cred;
      break;
    }
  }
  if (!foundCred) {
    xSemaphoreGive(cacheMutex);
    return {"denied", "card_unknown"};
  }

  if (foundCred->status == "blocked") {
    xSemaphoreGive(cacheMutex);
    return {"denied", "card_blocked"};
  }
  if (foundCred->status == "lost") {
    xSemaphoreGive(cacheMutex);
    return {"denied", "card_lost"};
  }
  if (foundCred->status == "retired" || foundCred->status != "active") {
    xSemaphoreGive(cacheMutex);
    return {"denied", "card_retired"};
  }

  const CachedEmployee* foundEmp = nullptr;
  for (const auto& emp : gEmployees) {
    if (emp.id == foundCred->employeeId) {
      foundEmp = &emp;
      break;
    }
  }
  if (!foundEmp || foundEmp->status != "active") {
    xSemaphoreGive(cacheMutex);
    return {"denied", "employee_inactive"};
  }

  time_t nowEpoch = time(nullptr);
  if (nowEpoch < 1700000000) {
    nowEpoch = static_cast<time_t>(prefs.getULong64("lastEpoch", 1735689600ULL) + (millis() / 1000ULL));
  }
  struct tm localTm;
  localtime_r(&nowEpoch, &localTm);
  const int16_t currentMinutes = static_cast<int16_t>(localTm.tm_hour * 60 + localTm.tm_min);
  const uint8_t currentDayBit  = static_cast<uint8_t>(1U << (localTm.tm_wday % 7));

  bool hasAnyPerm = false;
  const char* denialReason = "permission_missing";

  for (const auto& perm : gPermissions) {
    if (perm.employeeId != foundEmp->id || perm.areaId != PRIMARY_AREA_ID) {
      continue;
    }
    hasAnyPerm = true;

    if (perm.validToEpoch > 0 && nowEpoch >= perm.validToEpoch) {
      denialReason = "permission_expired";
      continue;
    }
    if (perm.validFromEpoch > 0 && nowEpoch < perm.validFromEpoch) {
      denialReason = "permission_outside_schedule";
      continue;
    }
    if (perm.hasSchedule) {
      const bool dayAllowed = (perm.daysMask & currentDayBit) != 0;
      const bool timeAllowed =
        (perm.startMinutes < 0 || currentMinutes >= perm.startMinutes) &&
        (perm.endMinutes < 0   || currentMinutes <= perm.endMinutes);
      if (!dayAllowed || !timeAllowed) {
        denialReason = "permission_outside_schedule";
        continue;
      }
    }

    xSemaphoreGive(cacheMutex);
    return {"granted", "allowed"};
  }

  xSemaphoreGive(cacheMutex);
  return {"denied", hasAnyPerm ? denialReason : "permission_missing"};
}

// ============================================================================
// COLA PERSISTENTE DE EVENTOS EN LITTLEFS (JSON LINES)
// ============================================================================
size_t countQueuedEventsUnlocked() {
  if (!LittleFS.exists(PATH_QUEUE)) return 0;
  File f = LittleFS.open(PATH_QUEUE, "r");
  if (!f) return 0;
  size_t count = 0;
  while (f.available()) {
    String line = f.readStringUntil('\n');
    line.trim();
    if (line.length() > 0) count++;
  }
  f.close();
  return count;
}

void enqueueAccessEvent(const String& cardUid,
                        const EvaluationResult& result,
                        const char* direction,
                        uint32_t latencyMs) {
  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(2000)) != pdTRUE) {
    Serial.println("[QUEUE] Timeout adquiriendo mutex de LittleFS.");
    return;
  }

  const uint64_t nextSeq = prefs.getULong64("seq", 0ULL) + 1ULL;
  prefs.putULong64("seq", nextSeq);

  char seqStr[24];
  snprintf(seqStr, sizeof(seqStr), "%llu", static_cast<unsigned long long>(nextSeq));

  const String shortEpoch = gDeviceEpoch.substring(0, 8);
  char clientEventId[64];
  snprintf(clientEventId, sizeof(clientEventId), "%s-%s-%06llu",
           DEVICE_CODE, shortEpoch.c_str(), static_cast<unsigned long long>(nextSeq));

  const bool isOnline = (WiFi.status() == WL_CONNECTED);

  JsonDocument ev;
  ev["clientEventId"]  = clientEventId;
  ev["cardUid"]        = cardUid;
  ev["deviceId"]       = DEVICE_CODE;
  ev["areaId"]         = PRIMARY_AREA_ID;
  ev["occurredAt"]     = getUtcIsoTimestamp();
  ev["decision"]       = result.decision;
  ev["reasonCode"]     = result.reasonCode;
  ev["deviceEpoch"]    = gDeviceEpoch;
  ev["deviceSequence"] = seqStr;

  JsonObject meta         = ev["metadata"].to<JsonObject>();
  meta["direction"]       = direction;
  meta["reader"]          = "RC522";
  meta["protocol"]        = "ISO14443A";
  meta["hardwareModel"]   = HARDWARE_MODEL;
  meta["offline"]         = !isOnline;
  meta["firmwareVersion"] = FIRMWARE_VERSION;
  meta["configVersion"]   = gSyncVersion;
  meta["simulated"]       = false;
  meta["latencyMs"]       = latencyMs;
  meta["clockSynced"]     = gClockSynced;
  if (isOnline) {
    meta["rssi"] = WiFi.RSSI();
  }
#if defined(CONFIG_IDF_TARGET_ESP32S3)
  meta["temperature"] = serialized(String(temperatureRead(), 1));
#endif

  File qFile = LittleFS.open(PATH_QUEUE, "a");
  if (qFile) {
    serializeJson(ev, qFile);
    qFile.println();
    qFile.close();
    gPendingEventsCount = countQueuedEventsUnlocked();
  } else {
    Serial.println("[QUEUE] Error abriendo /events_queue.jsonl.");
  }

  xSemaphoreGive(fsMutex);

  Serial.printf("[EVENT] %s | %s (%s) | uid=%s | dir=%s | seq=%s | cola=%u\n",
                clientEventId, result.decision, result.reasonCode,
                cardUid.c_str(), direction, seqStr,
                static_cast<unsigned>(gPendingEventsCount));
}

// ============================================================================
// CLIENTE HTTP/HTTPS OPTIMIZADO PARA LA SRAM DEL ESP32 ESTANDAR
// ============================================================================
bool beginHttpRequest(HTTPClient& http,
                      WiFiClient& plainClient,
                      WiFiClientSecure& secureClient,
                      const String& url) {
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setConnectTimeout(15000);
  if (url.startsWith("https://")) {
    if (TLS_INSECURE || strlen(ROOT_CA_PEM) == 0) {
      secureClient.setInsecure();
    } else {
      secureClient.setCACert(ROOT_CA_PEM);
    }
    return http.begin(secureClient, url);
  }
  return http.begin(plainClient, url);
}

// Solo hace pre-ping a /health cuando la API podria estar dormida (ahorra un handshake TLS en RAM)
bool ensureApiAwake() {
  if (gLastApiSuccessMs > 0 && (millis() - gLastApiSuccessMs < WARM_API_WINDOW_MS)) {
    return true;
  }
  WiFiClient plain;
  WiFiClientSecure secure;
  HTTPClient http;
  const String url = String(API_BASE_URL) + "/health";
  if (!beginHttpRequest(http, plain, secure, url)) return false;
  const int code = http.GET();
  http.end();
  if (code == 200) {
    gLastApiSuccessMs = millis();
    return true;
  }
  return false;
}

void syncConfigurationFromApi() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!ensureApiAwake()) {
    Serial.println("[SYNC] API no disponible o despertando de cold start...");
    return;
  }

  WiFiClient plain;
  WiFiClientSecure secure;
  HTTPClient http;

  const String url = String(API_BASE_URL) + "/devices/" + DEVICE_CODE + "/sync";
  if (!beginHttpRequest(http, plain, secure, url)) return;

  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  const String knownEtag = prefs.getString("etag", "");
  if (knownEtag.length() > 0 && LittleFS.exists(PATH_CONFIG)) {
    http.addHeader("If-None-Match", String("\"") + knownEtag + "\"");
  }

  const char* headerKeys[] = {"ETag"};
  http.collectHeaders(headerKeys, 1);

  const int status = http.GET();
  if (status == 304) {
    gLastApiSuccessMs = millis();
    Serial.printf("[SYNC] 304 Not Modified (configVersion=%s al dia).\n", knownEtag.c_str());
    http.end();
    return;
  }

  if (status != 200) {
    gLastApiSuccessMs = 0; // Forzar chequeo /health en el proximo intento
    Serial.printf("[SYNC] Error HTTP %d en GET /sync: %s\n", status, http.getString().c_str());
    http.end();
    return;
  }

  gLastApiSuccessMs = millis();
  const String payload = http.getString();
  String etag = http.header("ETag");
  etag.replace("\"", "");
  etag.trim();
  http.end();

  JsonDocument testDoc;
  if (deserializeJson(testDoc, payload) != DeserializationError::Ok) {
    Serial.println("[SYNC] JSON corrupto o incompleto; se conserva cache previa.");
    return;
  }

  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(5000)) == pdTRUE) {
    File tmp = LittleFS.open(PATH_TEMP_CFG, "w");
    if (tmp) {
      tmp.print(payload);
      tmp.close();
      LittleFS.remove(PATH_CONFIG);
      LittleFS.rename(PATH_TEMP_CFG, PATH_CONFIG);
    }
    xSemaphoreGive(fsMutex);
  }

  if (loadConfigFromLittleFS()) {
    const String versionToSave = etag.length() > 0 ? etag : (testDoc["syncVersion"] | "0");
    prefs.putString("etag", versionToSave);
    Serial.printf("[SYNC] 200 OK -> Configuracion actualizada a version %s.\n",
                  versionToSave.c_str());
  }
}

void flushOfflineEventsToApi() {
  if (WiFi.status() != WL_CONNECTED) return;

  std::vector<String> batchLines;
  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(3000)) == pdTRUE) {
    if (LittleFS.exists(PATH_QUEUE)) {
      File q = LittleFS.open(PATH_QUEUE, "r");
      while (q && q.available() && batchLines.size() < MAX_EVENTS_PER_BATCH) {
        String line = q.readStringUntil('\n');
        line.trim();
        if (line.length() > 0) batchLines.push_back(line);
      }
      if (q) q.close();
    }
    xSemaphoreGive(fsMutex);
  }

  if (batchLines.empty()) return;
  if (!ensureApiAwake()) return;

  String requestBody;
  requestBody.reserve(batchLines.size() * 380 + 64);
  requestBody = String("{\"deviceId\":\"") + DEVICE_CODE + "\",\"events\":[";
  for (size_t i = 0; i < batchLines.size(); i++) {
    if (i > 0) requestBody += ",";
    requestBody += batchLines[i];
  }
  requestBody += "]}";

  WiFiClient plain;
  WiFiClientSecure secure;
  HTTPClient http;
  const String url = String(API_BASE_URL) + "/devices/" + DEVICE_CODE + "/events/sync";
  if (!beginHttpRequest(http, plain, secure, url)) return;

  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  http.addHeader("Content-Type", "application/json");

  const int status = http.POST(requestBody);
  const String responseBody = http.getString();
  http.end();

  if (status != 200) {
    gLastApiSuccessMs = 0;
    Serial.printf("[EVENTS] Fallo subida HTTP %d (eventos seguros en Flash): %s\n",
                  status, responseBody.c_str());
    return;
  }

  gLastApiSuccessMs = millis();
  JsonDocument respDoc;
  if (deserializeJson(respDoc, responseBody) != DeserializationError::Ok) {
    Serial.println("[EVENTS] Respuesta 200 invalida; se reintentara en el siguiente ciclo.");
    return;
  }

  std::vector<String> doneIds;
  std::vector<String> rejectedIds;

  for (const char* id : respDoc["accepted"].as<JsonArray>()) {
    if (id) doneIds.emplace_back(id);
  }
  for (const char* id : respDoc["duplicated"].as<JsonArray>()) {
    if (id) doneIds.emplace_back(id);
  }
  for (JsonObject rej : respDoc["rejected"].as<JsonArray>()) {
    const char* id  = rej["clientEventId"] | "";
    const char* rc  = rej["reasonCode"] | "unknown";
    const char* msg = rej["message"] | "";
    if (strlen(id) > 0) {
      rejectedIds.emplace_back(id);
      Serial.printf("[EVENTS][RECHAZADO] %s -> %s (%s)\n", id, rc, msg);
    }
  }

  // Reescribir la cola sin perder lecturas nuevas hechas por Core 1 durante el POST
  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(5000)) == pdTRUE) {
    File src = LittleFS.open(PATH_QUEUE, "r");
    File dst = LittleFS.open(PATH_TEMP_Q, "w");
    File rejFile = rejectedIds.empty() ? File() : LittleFS.open(PATH_REJECTED, "a");

    while (src && src.available()) {
      String line = src.readStringUntil('\n');
      line.trim();
      if (line.length() == 0) continue;

      JsonDocument itemDoc;
      String itemId = "";
      if (deserializeJson(itemDoc, line) == DeserializationError::Ok) {
        itemId = itemDoc["clientEventId"] | "";
      }

      bool isDone = false;
      for (const auto& id : doneIds) {
        if (id == itemId) { isDone = true; break; }
      }
      if (isDone) continue;

      bool isRejected = false;
      for (const auto& id : rejectedIds) {
        if (id == itemId) { isRejected = true; break; }
      }
      if (isRejected) {
        if (rejFile) { rejFile.println(line); }
        continue;
      }

      dst.println(line);
    }

    if (src) src.close();
    if (dst) dst.close();
    if (rejFile) rejFile.close();

    LittleFS.remove(PATH_QUEUE);
    LittleFS.rename(PATH_TEMP_Q, PATH_QUEUE);
    gPendingEventsCount = countQueuedEventsUnlocked();
    xSemaphoreGive(fsMutex);
  }

  Serial.printf("[EVENTS] Lote procesado -> ok/dup=%u | rechazados=%u | restantes=%u | heap=%u\n",
                static_cast<unsigned>(doneIds.size()),
                static_cast<unsigned>(rejectedIds.size()),
                static_cast<unsigned>(gPendingEventsCount),
                static_cast<unsigned>(ESP.getFreeHeap()));
}

// ============================================================================
// TAREA ASINCRONA EN CORE 0 (WI-FI + NTP + API SYNC)
// ============================================================================
void networkSyncTask(void* /*pvParameters*/) {
  uint32_t lastSyncMs  = 0;
  uint32_t lastFlushMs = 0;
  uint32_t lastWifiTry = 0;
  bool firstSyncDone   = false;

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  for (;;) {
    const uint32_t nowMs = millis();

    if (WiFi.status() != WL_CONNECTED) {
      if (nowMs - lastWifiTry >= 15000) {
        lastWifiTry = nowMs;
        Serial.println("[WIFI] Desconectado; reintentando en segundo plano (modo offline activo)...");
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      }
      digitalWrite(PIN_LED_BLUE, gPendingEventsCount > 0 ? HIGH : LOW);
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }

    if (!gClockSynced) {
      configTzTime(POSIX_TIMEZONE, NTP_SERVER_1, NTP_SERVER_2);
      struct tm tmCheck;
      if (getLocalTime(&tmCheck, 3000)) {
        gClockSynced = true;
        const time_t epochNow = time(nullptr);
        prefs.putULong64("lastEpoch", static_cast<uint64_t>(epochNow));
        Serial.printf("[NTP] Reloj sincronizado (epoch=%lld).\n", static_cast<long long>(epochNow));
      }
    } else {
      const time_t epochNow = time(nullptr);
      if (epochNow > 1700000000) {
        prefs.putULong64("lastEpoch", static_cast<uint64_t>(epochNow));
      }
    }

    if (!firstSyncDone || (nowMs - lastSyncMs >= SYNC_INTERVAL_MS)) {
      digitalWrite(PIN_LED_BLUE, HIGH);
      syncConfigurationFromApi();
      lastSyncMs = millis();
      firstSyncDone = true;
    }

    if (gPendingEventsCount > 0 && (nowMs - lastFlushMs >= EVENT_FLUSH_INTERVAL_MS)) {
      digitalWrite(PIN_LED_BLUE, HIGH);
      flushOfflineEventsToApi();
      lastFlushMs = millis();
    }

    digitalWrite(PIN_LED_BLUE, gPendingEventsCount > 0 ? HIGH : LOW);
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}

// ============================================================================
// SETUP Y LOOP DE TIEMPO REAL EN CORE 1 (PUERTA + RFID)
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.printf("\n=== CONTROLADOR OFFLINE-FIRST ACCESA [%s] ===\n", HARDWARE_MODEL);

  pinMode(PIN_RELAY, OUTPUT);
  setRelayState(false);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_LED_BLUE, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_DIRECTION_BTN, INPUT_PULLUP);

  setenv("TZ", POSIX_TIMEZONE, 1);
  tzset();

  cacheMutex = xSemaphoreCreateMutex();
  fsMutex    = xSemaphoreCreateMutex();

  prefs.begin("scaccess", false);
  gDeviceEpoch = prefs.getString("epoch", "");
  if (gDeviceEpoch.length() != 36) {
    gDeviceEpoch = generateUuidV4();
    prefs.putString("epoch", gDeviceEpoch);
  }
  Serial.printf("[BOOT] deviceCode=%s | epoch=%s | heap=%u\n",
                DEVICE_CODE, gDeviceEpoch.c_str(), static_cast<unsigned>(ESP.getFreeHeap()));

  if (!LittleFS.begin(true)) {
    Serial.println("[FATAL] No se pudo montar LittleFS.");
  } else {
    loadConfigFromLittleFS();
    if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(2000)) == pdTRUE) {
      gPendingEventsCount = countQueuedEventsUnlocked();
      xSemaphoreGive(fsMutex);
    }
    Serial.printf("[BOOT] Eventos pendientes en cola local: %u\n",
                  static_cast<unsigned>(gPendingEventsCount));
  }

  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  gLastRfidReinitMs = millis();

  // Stack de 10 KB en Core 0 suficiente para mbedTLS + HTTPClient en ESP32 normal y S3
  xTaskCreatePinnedToCore(
    networkSyncTask,
    "NetworkSyncTask",
    10240,
    nullptr,
    1,
    nullptr,
    0
  );
}

void loop() {
  const uint32_t nowMs = millis();

  if (gDoorUnlocked && (nowMs - gDoorUnlockStartMs >= DOOR_UNLOCK_MS)) {
    setRelayState(false);
  }

  if (gLedOffAtMs > 0 && nowMs >= gLedOffAtMs) {
    digitalWrite(PIN_LED_GREEN, LOW);
    digitalWrite(PIN_LED_RED, LOW);
    gLedOffAtMs = 0;
  }

  if (nowMs - gLastRfidReinitMs >= RFID_WATCHDOG_MS) {
    gLastRfidReinitMs = nowMs;
    rfid.PCD_Init();
  }

  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(15);
    return;
  }

  const uint32_t startEvalMs = millis();
  char uidBuf[33] = {0};
  for (byte i = 0; i < rfid.uid.size && i < 16; i++) {
    snprintf(&uidBuf[i * 2], 3, "%02X", rfid.uid.uidByte[i]);
  }
  const String cardUid(uidBuf);

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  if (cardUid == gLastCardUid && (nowMs - gLastCardReadMs < CARD_COOLDOWN_MS)) {
    return;
  }
  gLastCardUid    = cardUid;
  gLastCardReadMs = nowMs;

  const EvaluationResult eval = evaluateCardOffline(cardUid);
  const uint32_t latencyMs = millis() - startEvalMs;
  const char* direction = (digitalRead(PIN_DIRECTION_BTN) == LOW) ? "exit" : "entry";

  if (strcmp(eval.decision, "granted") == 0) {
    setRelayState(true);
    digitalWrite(PIN_LED_RED, LOW);
    digitalWrite(PIN_LED_GREEN, HIGH);
    gLedOffAtMs = millis() + DOOR_UNLOCK_MS;
    playBuzzerPattern(true);
  } else {
    setRelayState(false);
    digitalWrite(PIN_LED_GREEN, LOW);
    digitalWrite(PIN_LED_RED, HIGH);
    gLedOffAtMs = millis() + 1500;
    playBuzzerPattern(false);
  }

  enqueueAccessEvent(cardUid, eval, direction, latencyMs);
}
```

---

## 7. Protocolo de Pruebas Paso a Paso (End-to-End y Offline)

Ejecuta estas 6 pruebas en orden (con el ESP32 normal alimentado primero solo por USB antes de acoplar la etapa de 12 V):

| # | Prueba | Acción a Realizar | Resultado Esperado en Hardware y Sistema |
| :---: | :--- | :--- | :--- |
| **1** | **Diagnóstico en seco (solo USB)** | Conecta solo el ESP32 normal + RC522 + LEDs por USB (sin la fuente de 12 V) y corre el Sketch 6.2. | Imprime `=== DIAGNOSTICO ACCESA [ESP32-WROOM-32 (VSPI)] ===` y `VersionReg: 0x91` o `0x92`. Al pasar tarjetas imprime su `cardUid` par en mayúsculas. |
| **2** | **Arranque y Primera Sincronización** | Carga el firmware 6.3 con `DEVICE_TOKEN` y Wi-Fi 2.4 GHz configurados. | Imprime `[NTP] Reloj sincronizado`, `[SYNC] 200 OK` y luego `[SYNC] 304 Not Modified`. En la consola web pasa a **En línea**. |
| **3** | **Acceso Concedido (`entry` y `exit`)** | Presenta una tarjeta activa con permiso vigente (`GPIO 4` libre = `entry`, presionado a `GND` = `exit`). | Relé abre `3 s`, LED verde, `1 beep`. El evento aparece en **Bitácora**, actualiza presencia en el **Croquis de Áreas** y se refleja en la **App Móvil**. |
| **4** | **Tarjeta No Registrada (`card_unknown`)** | Acerca un llavero MIFARE no dado de alta. | Relé cerrado, LED rojo, `3 beeps`. Se registra en bitácora como `denied` / `card_unknown` con `employeeId: null`. |
| **5** | **Operación Offline-First Real** | **Apaga el hotspot Wi-Fi**. Pasa 1 tarjeta válida y 1 desconocida. Luego **enciende el Wi-Fi**. | Sin red, abre en `< 35 ms` y el **LED Azul queda encendido fijo** (`cola=2`). Al reconectar sube el lote con `metadata.offline: true` y preserva la diferencia entre `occurredAt` y `receivedAt`. |
| **6** | **Bloqueo Remoto y Corte Eléctrico** | Bloquea la tarjeta en la consola web (`blocked`), espera `<= 45 s` y vuelve a pasarla. | El ESP32 recibe `200 OK`, recarga `/config.json` y ahora **deniega** con `card_blocked`. Si desenergizas con eventos en cola, `LittleFS` los conserva al reencender. |

---

## 8. Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)

### 8.1 Fallas Eléctricas, de Pines y Carga en ESP32 Normal (`WROOM-32`) y ESP32-S3

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| El regulador `AMS1117` o el chip del ESP32 **se calienta de inmediato al conectar** | 1. El Buck `LM2596` entrega `> 5.5 V` sin calibrar.<br>2. Conflicto por conectar `VIN` externo y cable USB a la vez.<br>3. Corto entre `3V3` y `GND` o `+12 V` tocando un pin. | **Desconecta la energía en el acto.** Mide con multímetro que el Buck dé `5.00 V`, desconecta `VIN` mientras uses USB, y mantén los cables de `+12 V` fuera de la protoboard. |
| Reinicio infinito en ESP32 normal (`flash read err, 1000` o `IllegalInstruction`) | Conectaste cables en **`GPIO 6..11`** (Flash interna del `WROOM-32`) o algo mantiene **`GPIO 12`** en `HIGH` al encender. | En el ESP32 normal **jamás uses `GPIO 6..12`**. Cablea el RC522 exclusivamente en el bus **VSPI (`GPIO 5, 18, 23, 19, 22`)** de la Tabla 3.2. |
| Windows no muestra ningún puerto `COM` al conectar el ESP32 normal | Falta el controlador del chip puente USB-Serie (`CP2102` o `CH340`) o el cable micro-USB es solo de carga. | Mira la serigrafía del chip junto al USB de tu ESP32: instala el driver **Silicon Labs CP210x** o **WCH CH340**, y prueba con un cable USB que transfiera datos. |
| PlatformIO / Arduino se queda en `Connecting........_____` y da *Timed out waiting for packet header* | El circuito auto-reset (`DTR`/`RTS`) de algunos clones `ESP32 DevKit V1` no entra solo en modo descarga. | Cuando veas `Connecting...` en pantalla, **mantén presionado el botón `BOOT`** del ESP32 hasta que inicie `Writing at 0x00010000...` y suéltalo. *(Opcional: coloca un capacitor electrolítico de `10 µF` entre `EN` y `GND`).* |
| Mensaje `Brownout detector was triggered` justo al iniciar `WiFi.begin()` en ESP32 normal | El pico de corriente del radio Wi-Fi (`~350 mA`) tumba el voltaje por un cable micro-USB largo/delgado o puerto USB débil. | Usa un cable USB corto y grueso conectado directo a la placa madre, y coloca un capacitor de **`100 µF`** entre `3V3` y `GND` del ESP32. |
| Monitor Serie muestra `VersionReg: 0x00` o `0xFF` en el RC522 | Pines del RC522 sin soldar, cruce `MOSI(23)`/`MISO(19)` en ESP32 normal, o el RC522 sufrió daño previo con `5V` junto al S3 anterior. | **Ojo:** si el RC522 estaba conectado cuando se quemó el ESP32-S3, revisa que no esté en corto entre su pin `3.3V` y `GND` antes de conectarlo al ESP32 normal. Si mide `< 100 Ω` entre `3.3V` y `GND`, reemplaza también el módulo RC522. |
| El ESP32 se reinicia cuando la cerradura de 12 V se activa o desactiva | Falta el diodo *flyback* `1N4007` en la bobina o ruido EMI acoplado al bus SPI. | Instala el diodo **`1N4007`** (franja hacia `+12 V`) en las terminales de la cerradura y separa los cables de 12 V al menos 10 cm de los cables SPI del RC522. |
| Acercas una tarjeta RFID y ni siquiera el diagnóstico la detecta | Credencial de **125 kHz (`EM4100` / `TK4100`)** incompatible con el lector RC522 de **13.56 MHz**. | Usa únicamente tarjetas o llaveros **MIFARE 13.56 MHz (`ISO 14443-3A`)**. |
| Conectaste un botón o LED en `GPIO 34, 35, 36 o 39` del ESP32 normal y no responde | Esos 4 pines en el ESP32 clásico son **solo entrada (`GPI`)**: no tienen salida digital ni `INPUT_PULLUP`. | Usa exactamente los GPIOs bidireccionales de la Tabla 3.2 (`GPIO 4, 25, 26, 27, 32, 33`). |

---

### 8.2 Problemas de Conectividad Wi-Fi, Red Universitaria, NTP y HTTPS

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| `[WIFI] Desconectado` permanente con SSID y clave correctos | Red exclusivamente **5 GHz** o red empresarial (`eduroam` / WPA2-Enterprise / Portal Cautivo en campus UTT). | Tanto el ESP32 normal como el S3 operan **solo en 2.4 GHz WPA2-PSK**. Activa un *Hotspot* en banda **2.4 GHz (Máxima compatibilidad)**. |
| Conectado al Wi-Fi, pero `HTTP -1` hacia la API local | 1. `localhost` en `API_BASE_URL`.<br>2. Firewall de Windows bloqueando TCP `3000`.<br>3. *AP Isolation* en el router. | Usa la IPv4 LAN de tu PC (`http://192.168.x.x:3000/api/v1`), habilita la regla TCP `3000` en el Firewall y marca la red como **Privada**. |
| Primera sincronización tarda ~25 s contra Render | **Cold Start de Render Free** tras 15 minutos sin tráfico. | El firmware usa `HTTP_TIMEOUT_MS = 35000` en el Core 0 sin bloquear la puerta. Para demos, abre `/api/v1/health` 2 minutos antes. |
| Error SSL/TLS o reinicio por falta de memoria (`heap`) en HTTPS | En el ESP32 normal (sin PSRAM), abrir múltiples clientes `WiFiClientSecure` simultáneos agota la SRAM (`~40 KB` por sesión TLS). | El firmware de esta guía abre **una sola conexión TLS a la vez**, reserva `MAX_EVENTS_PER_BATCH = 20` y evita hacer `/health` redundante cuando la API ya respondió recientemente. |

---

### 8.3 Errores HTTP y Rechazos de Contrato del Lado de la API

| Código / Respuesta de la API | Mensaje o Código Interno | Causa Exacta en el Backend (`apps/api`) | Cómo Corregirlo |
| :--- | :--- | :--- | :--- |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceSequence` | Enviado como entero (`1`) en vez de string (`"1"`). | Serializar siempre `deviceSequence` como cadena numérica entre comillas. |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceEpoch` | String que no cumple formato UUID (`"boot-01"`). | Mantener `generateUuidV4()` del firmware (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`). |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `occurredAt` | Fecha sin sufijo `Z` ni zona horaria. | Formatear siempre en UTC terminado en `Z` (`getUtcIsoTimestamp()`). |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `areaId` | Se envió el código corto (`"LAB_ELECTRONICS"`) en vez del UUID. | Poner el UUID real del área en `PRIMARY_AREA_ID`. |
| **`401 Unauthorized`** | `Invalid device credentials` | Falta `Bearer `, token incompleto o credencial revocada. | Emitir nuevo token `<tokenId>.<secret>` en la consola web y actualizar `DEVICE_TOKEN`. |
| **`403 Forbidden`** | `Device token does not match requested device` | El token pertenece a otro `deviceCode`. | Alinear `DEVICE_CODE` con el controlador dueño del token. |
| **`403 Forbidden`** | `Device is not active` | Estado del controlador en `maintenance` o `inactive`. | Cambiar estado a **`active`** en la consola web. |
| **`200 OK` con `rejected[]`** | `invalid_decision_reason` / `card_unknown` | Par incoherente `(decision, reasonCode)` o `granted` a tarjeta inexistente. | Respetar la Matriz 5.2; los rechazados se aíslan en `/events_rejected.jsonl`. |
| **`200 OK` en `/sync` vacío** | `areas: []`, `credentials: []` | El controlador no tiene `areaIds` activas asignadas o el empleado activo aún no tiene permiso en esa área. | Asignar el área al controlador y otorgar al menos un permiso vigente en **Permisos de acceso**. |

---

### 8.4 Problemas de Visualización en Consola Web y App Móvil

| Síntoma Observado | Causa Raíz | Solución |
| :--- | :--- | :--- |
| El evento aparece en **Bitácora**, pero el **Croquis de Áreas** no mueve al empleado | Evento `denied`, falta `metadata.direction` (`"entry"`/`"exit"`) o área fuera de los códigos del croquis. | Asegurar `metadata.direction` y usar códigos de área del croquis (`MAIN_ENTRANCE`, `LAB_ELECTRONICS`, `SERVER_ROOM`, `ADMIN_OFFICES`, `WAREHOUSE_RFID`, `QA_TEST_AREA`). |
| El Dashboard marca **`outOfSync`** pese a subir eventos | Solo `GET .../sync` iguala `device_sync_state.configVersion`. | Esperar el ciclo de `45 s` de `syncConfigurationFromApi()` o reiniciar con Wi-Fi activo. |
| El empleado no ve sus accesos en la **App Móvil** | La cuenta `user_accounts` no tiene `employeeId` vinculado al titular de la tarjeta. | Vincular la cuenta al empleado en la pestaña **Usuarios** (`admin`). |

---

## 9. Lista Rápida de Verificación Pre-Demo / Pre-Producción

- [ ] **Inspección post-incidente:** si reutilizas el módulo **RC522** o relé que estaban con el ESP32-S3 quemado, mediste con multímetro que **no estén en cortocircuito** entre `VCC` y `GND` antes de conectarlos al ESP32 normal.
- [ ] Regulador Buck calibrado en vacío a **5.00 V DC exactos**, cables de `+12 V` **fuera de la protoboard**, y pin `VIN` desconectado mientras el ESP32 normal esté conectado por USB a la laptop.
- [ ] Cableado del **ESP32 normal (`WROOM-32`)** en bus **VSPI (`GPIO 5, 18, 23, 19, 22`)** y relé en **`GPIO 26`**, dejando totalmente libres **`GPIO 6..12`**.
- [ ] Diodo **`1N4007`** instalado sobre la cerradura de 12 V (franja plateada hacia `+12 V`).
- [ ] Área activa, Empleado activo, Tarjeta RFID activa y Permiso vigente dados de alta en la consola web **Accesa**, y `DEVICE_TOKEN` copiado en `config.h`.
- [ ] Hotspot Wi-Fi en **2.4 GHz** y `/api/v1/health` despierto 2 minutos antes de la demostración.

---

## Referencias Cruzadas del Repositorio

- [Arquitectura del Sistema (`docs/ARCHITECTURE.md`)](ARCHITECTURE.md)
- [Contratos HTTP `/api/v1` (`docs/API-CONTRACTS.md`)](API-CONTRACTS.md)
- [Modelo de Base de Datos (`docs/DATABASE.md`)](DATABASE.md)
- [Guía de Desarrollo y Despliegue (`docs/DEVELOPMENT.md`)](DEVELOPMENT.md)
- [Catálogo de Datos QA (`docs/QA-TEST-DATA.md`)](QA-TEST-DATA.md)
- [ADR-0006: Offline-first solo en el controlador físico (`docs/adr/0006-edge-offline-first.md`)](adr/0006-edge-offline-first.md)
- [ADR-0009: Autenticación de dispositivos físicos (`docs/adr/0009-device-authentication.md`)](adr/0009-device-authentication.md)
- [ADR-0010: Sincronización offline e idempotencia (`docs/adr/0010-offline-sync-and-idempotency.md`)](adr/0010-offline-sync-and-idempotency.md)
