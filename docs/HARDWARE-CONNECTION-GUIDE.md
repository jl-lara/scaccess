# Guía Detallada de Conexión de Hardware con la API y el Sistema (ESP32 + RC522)

**Proyecto:** Sistema de Control de Acceso (**Accesa / SCAccess**)  
**Institución:** Universidad Tecnológica de Tijuana (UTT)  
**Hardware objetivo:** Microcontrolador **ESP32 (`ESP-WROOM-32` / `ESP32 DevKit V1`)** + lector RFID **MFRC522 (`RC522`, 13.56 MHz)** + módulo de relé optoacoplado + cerradura eléctrica de 12 V DC.  
**Alcance:** Protección eléctrica preventiva, diagrama de conexión pin a pin, ensamblaje paso a paso, preparación del backend (`/api/v1`) y consola web, firmware completo *offline-first* de doble núcleo en C++, protocolo de pruebas y catálogo exhaustivo de solución de problemas.

---

## Tabla de Contenidos

1. [Arquitectura de Integración Hardware–API (Offline-First)](#1-arquitectura-de-integración-hardwareapi-offline-first)
2. [Lista de Materiales (BOM) y Reglas de Protección Eléctrica](#2-lista-de-materiales-bom-y-reglas-de-protección-eléctrica)
3. [Diagrama de Conexión y Pinout Paso a Paso (ESP32 + RC522)](#3-diagrama-de-conexión-y-pinout-paso-a-paso-esp32--rc522)
4. [Preparación Paso a Paso del Lado de la API y Consola Web](#4-preparación-paso-a-paso-del-lado-de-la-api-y-consola-web)
5. [Contratos Técnicos y Reglas de Negocio para el Firmware](#5-contratos-técnicos-y-reglas-de-negocio-para-el-firmware)
6. [Entorno de Desarrollo y Código Completo del Dispositivo (ESP32)](#6-entorno-de-desarrollo-y-código-completo-del-dispositivo-esp32)
7. [Protocolo de Pruebas Paso a Paso (End-to-End y Offline)](#7-protocolo-de-pruebas-paso-a-paso-end-to-end-y-offline)
8. [Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)](#8-catálogo-exhaustivo-de-posibles-problemas-y-soluciones-troubleshooting)
9. [Lista Rápida de Verificación Pre-Demo / Pre-Producción](#9-lista-rápida-de-verificación-pre-demo--pre-producción)

---

## 1. Arquitectura de Integración Hardware–API (Offline-First)

Conforme a [ARCHITECTURE.md](ARCHITECTURE.md) y [ADR-0006](adr/0006-edge-offline-first.md), **únicamente el controlador físico ESP32 opera bajo un modelo *offline-first***. Ni la consola web administrativa (`apps/admin`) ni la aplicación móvil (`apps/mobile`) almacenan catálogos locales para autorizar puertas; el **ESP32** toma el 100 % de las decisiones físicas en sitio consultando su memoria local y sincroniza de manera asíncrona con el backend (`apps/api`).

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
        Core0->>API: GET /api/v1/health (cuando requiere despertar cold start)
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

### Aprovechamiento de los dos núcleos del ESP32 (`ESP-WROOM-32`)

El microcontrolador **ESP32** cuenta con dos núcleos Xtensa LX6 a 240 MHz y 520 KB de SRAM. Para garantizar respuesta instantánea en puerta incluso con conexiones lentas o caídas de Internet, el firmware divide las tareas con FreeRTOS:

- **Core 1 (Tiempo Real en Puerta):** atiende exclusivamente el bus **VSPI** del lector **RC522**, evalúa credenciales contra la caché en RAM, activa el relé mediante temporizador no bloqueante (`millis()`), maneja LEDs/buzzer y escribe cada evento en `LittleFS`. Tiempo de decisión típico: **15 a 35 ms**.
- **Core 0 (Sincronización y Red):** gestiona la reconexión Wi-Fi 2.4 GHz, reloj NTP, chequeo de despertar `/api/v1/health`, descarga diferencial de configuración (`GET .../sync`) y envío por lotes de hasta `20` eventos (`POST .../events/sync`). Aunque el servidor tarde 25 segundos en despertar de un *cold start* en Render Free, **el lector RFID jamás se detiene ni se bloquea**.

---

## 2. Lista de Materiales (BOM) y Reglas de Protección Eléctrica

### 2.1 Lista de materiales requerida

| Componente | Modelo Recomendado | Cant. | Voltaje Operativo | Función en el Sistema |
| :--- | :--- | :---: | :--- | :--- |
| **Microcontrolador** | `ESP32 DevKit V1` (`ESP-WROOM-32`, 30 o 38 pines) | 1 | Lógica **3.3 V** (alimentación `5V` por USB **o** `5.0 V` regulados en `VIN`) | Procesamiento dual-core, Wi-Fi 2.4 GHz, pila TLS, almacenamiento `LittleFS` y `NVS`. |
| **Lector RFID** | `MFRC522` (`RC522`) 13.56 MHz | 1 | **3.3 V DC estrictos** (pines SPI tolerantes a 3.3 V) | Lectura del UID de credenciales ISO/IEC 14443A (MIFARE Classic 1K / Ultralight / NTAG). |
| **Credenciales RFID** | Tarjetas o llaveros MIFARE 13.56 MHz | 3+ | Pasivas (RF) | Identificación física de empleados (UID de 4 o 7 bytes). **No usar tarjetas de 125 kHz**. |
| **Módulo de Relé** | Relé de 1 canal **optoacoplado** (5 V con disparo 3.3 V) | 1 | `VCC` 5 V, señal `IN` compatible 3.3 V | Aísla eléctricamente el pin del ESP32 respecto a la etapa de potencia de 12 V. |
| **Cerradura Eléctrica** | Solenoide 12 V DC (*Fail-Secure*) o electroimán | 1 | **12 V DC** (0.5 A – 1.2 A) | Actuador físico de apertura de puerta o maqueta. |
| **Diodo de Protección** | Rectificador **`1N4007`** (obligatorio) | 1 | 1000 V / 1 A | Diodo *flyback* en antiparalelo sobre la cerradura para absorber picos inductivos. |
| **Indicadores Visuales** | LED Verde + LED Rojo + LED Azul (5 mm) | 3 | ~2.0–3.2 V DC | Verde: `granted`; Rojo: `denied`; Azul: sincronizando / cola offline pendiente. |
| **Resistencias** | 220 Ω o 330 Ω (1/4 W) | 3 | — | Limitación de corriente para proteger los GPIOs del ESP32 (`< 10 mA` por pin). |
| **Indicador Acústico** | Buzzer activo de 3.3 V (`< 20 mA`) | 1 | **3.3 V DC** | Confirmación sonora (`1 beep` = concedido; `3 beeps` = denegado). |
| **Botón Selector / Salida** | Pulsador momentáneo o switch SPST | 1 | 3.3 V (`INPUT_PULLUP` interno) | Alterna sentido `entry` / `exit` para el Croquis de Áreas en vivo. |
| **Reloj RTC (Opcional)** | Módulo `DS3231` I2C con pila `CR2032` | 1 | **3.3 V DC** | Mantiene `occurredAt` exacto ante apagón total sin acceso inicial a NTP. |
| **Fuente Principal** | Eliminador regulado 12 V DC @ 2 A – 3 A | 1 | Salida 12 V DC | Alimenta la cerradura eléctrica y el convertidor reductor Buck. |
| **Regulador Reductor** | Convertidor Buck DC-DC `LM2596` o `MP1584` | 1 | Entrada 12 V -> Salida calibrada a **5.00 V DC** | Alimenta `VCC` del relé y `VIN` del ESP32 (cuando opera sin cable USB). |
| **Capacitores Filtro** | 1× Electrolítico `100 µF` (16 V+) + 1× Cerámico `100 nF` | 2 | — | Desacoplo en `3V3`/`GND` cerca del RC522 y estabilidad ante picos Wi-Fi. |

---

### 2.2 Las 5 reglas de oro para proteger el ESP32 contra quemaduras

> [!CAUTION]
> **Verifica estos 5 puntos con multímetro antes de energizar el circuito:**
> 1. **Mantén los `+12 V` completamente fuera de la protoboard:** un roce accidental de `12 V` contra cualquier `GPIO` o el riel de `3.3 V` destruye el chip ESP32 al instante. Conecta el `+12 V` directamente con borneras de tornillo entre la fuente, el borne `COM` del relé y la cerradura.
> 2. **Nunca conectes alimentación externa en `VIN`/`5V` y el cable USB de la PC al mismo tiempo:** en placas `ESP32 DevKit V1`, el diodo Schottky entre USB y `VIN` puede dañarse o retornar corriente hacia el puerto USB si el Buck entrega voltaje simultáneo. **Mientras conectes el ESP32 por USB a la computadora, deja desconectado el cable `OUT+` del Buck hacia `VIN`** (el Buck de `5.00 V` solo alimenta `VCC` del relé compartiendo `GND`). Conecta `OUT+` a `VIN` únicamente cuando operes sin cable USB.
> 3. **Calibra el `LM2596` en vacío antes de conectarlo:** de fábrica, el potenciómetro del `LM2596` suele venir arriba de `11 V`. Energízalo solo, gira el tornillo hasta medir **5.00 V ± 0.05 V** en `OUT+`/`OUT-` y apágalo antes de cablear el resto.
> 4. **Instala siempre el diodo `1N4007` en la cerradura:** sin diodo *flyback*, al abrirse el relé la bobina devuelve un pulso inverso de `-100 V` a `-200 V` que quema el regulador `AMS1117-3.3` o reinicia el ESP32. La **franja plateada (cátodo)** va hacia el positivo (`+12 V` del borne `NO`) y el extremo negro al negativo (`GND`).
> 5. **Conecta `3.3V` del RC522 únicamente al pin `3V3` del ESP32 (jamás a `5V` o `VIN`):** si reutilizas un módulo RC522 de un circuito previo que sufrió sobretensión, mide primero resistencia entre su pin `3.3V` y `GND`; si marca menos de `100 Ω` (cortocircuito), descártalo antes de conectarlo al ESP32.

---

## 3. Diagrama de Conexión y Pinout Paso a Paso (ESP32 + RC522)

### 3.1 Pines seguros y pines prohibidos en el ESP32 (`ESP-WROOM-32`)

El módulo `ESP-WROOM-32` tiene pines con funciones internas fijas que **no** deben tocarse:

- **PROHIBIDOS ABSOLUTOS (`GPIO 6, 7, 8, 9, 10, 11`):** están conectados internamente a la memoria Flash SPI del módulo (en placas de 38 pines aparecen como `CLK`, `SD0`, `SD1`, `SD2`, `SD3`, `CMD`). Conectar cualquier cable ahí bloquea el procesador.
- **Evitar `GPIO 12` (`MTDI`):** define el voltaje interno de la memoria Flash al encender (`3.3 V` vs `1.8 V`). Si arranca en `HIGH`, provoca reinicio infinito (`flash read err, 1000`).
- **Evitar `GPIO 0`, `GPIO 2` y `GPIO 15` para cargas permanentes:** pines de arranque (*boot strapping*; `GPIO 2` además controla el LED integrado de la placa).
- **Solo entrada (`GPIO 34, 35, 36/VP, 39/VN`):** **carecen de circuito de salida (`OUTPUT`)** y no poseen resistencias `INPUT_PULLUP` internas. No sirven para accionar relés, LEDs, buzzers ni botones directos a tierra.
- **Reservados para USB-Serie (`UART0`):** `GPIO 1` (`TX0`) y `GPIO 3` (`RX0`).

### 3.2 Tabla maestra de conexiones del ESP32

Toda la comunicación con el lector RFID utiliza el bus hardware nativo **VSPI** del ESP32:

| Módulo / Periférico | Pin en el Módulo | **Pin en ESP32 (`ESP-WROOM-32`)** | Función / Notas Técnicas |
| :--- | :--- | :---: | :--- |
| **RFID RC522** | `SDA` (`SS` / `CS`) | **`GPIO 5`** | Selección de esclavo SPI (`VSPI CS0`). |
| **RFID RC522** | `SCK` | **`GPIO 18`** | Reloj del bus SPI (`VSPI CLK`). |
| **RFID RC522** | `MOSI` | **`GPIO 23`** | Datos Maestro -> Esclavo (`VSPI MOSI`). |
| **RFID RC522** | `MISO` | **`GPIO 19`** | Datos Esclavo -> Maestro (`VSPI MISO`). |
| **RFID RC522** | `IRQ` | *Sin conectar* | No utilizado por la librería `MFRC522` en modo polling. |
| **RFID RC522** | `GND` | **`GND`** | Tierra común + capacitor `100 nF` hacia `3V3`. |
| **RFID RC522** | `RST` | **`GPIO 22`** | Reset por hardware del lector RFID. |
| **RFID RC522** | `3.3V` | **`3V3`** | **Estricto 3.3 V DC** (jamás `VIN` ni `5V`). |
| **Módulo Relé** | `IN` (Señal) | **`GPIO 26`** | Estable durante el arranque (sin pulsos fantasma al reiniciar). |
| **Módulo Relé** | `VCC` (`DC+`) | **`5.0 V` (Buck `OUT+`)** | Alimentación de la bobina de 5 V del módulo de relé. |
| **Módulo Relé** | `GND` (`DC-`) | **`GND`** | Tierra común unificada. |
| **LED Verde (Acceso)** | Ánodo (`+`) vía 220 Ω | **`GPIO 25`** | Cátodo (`-`) a `GND`. Encendido al conceder acceso. |
| **LED Rojo (Denegado)** | Ánodo (`+`) vía 220 Ω | **`GPIO 33`** | Cátodo (`-`) a `GND`. Encendido al denegar acceso. |
| **LED Azul (Sync/Cola)** | Ánodo (`+`) vía 220 Ω | **`GPIO 32`** | Parpadea al sincronizar; fijo si hay eventos pendientes offline. |
| **Buzzer Activo 3.3 V** | Positivo (`+`) | **`GPIO 27`** | Negativo (`-`) a `GND`. Si consume `> 20 mA`, intercalar NPN `2N2222`. |
| **Botón Entrada/Salida** | Terminal A | **`GPIO 4`** | Terminal B a `GND`. Usa `INPUT_PULLUP` (`HIGH`=`entry`, `LOW`=`exit`). |
| **RTC DS3231 (Opcional)** | `SDA` / `SCL` | **`GPIO 21` / `GPIO 17`** | `VCC` a `3V3`, `GND` a `GND` (`SCL` en `17` deja libre `GPIO 22` para `RST`). |

---

### 3.3 Diagrama de Conexión General y Pin a Pin

![Diagrama de conexión eléctrica ESP32 + RC522 + Relé + Cerradura 12V](esp32-wiring-diagram.svg)

#### Vista lógica de interconexión (Mermaid)

```mermaid
flowchart LR
    subgraph PWR["Etapa de Alimentación (Fuera de Protoboard)"]
        PSU["Fuente 12V DC (>= 2A)"]
        BUCK["Regulador Buck LM2596\n(Ajustado a 5.00 V DC)"]
        PSU -->|"+12V"| BUCK
    end

    subgraph MCU["Controlador ESP32 (ESP-WROOM-32)"]
        ESP["ESP32 DevKit V1\nLógica 3.3V · Wi-Fi 2.4 GHz"]
    end

    subgraph RFID_BOX["Lector RFID MFRC522 (13.56 MHz)"]
        RC["RC522\nSDA · SCK · MOSI · MISO · RST · 3.3V"]
    end

    subgraph UI_BOX["Indicadores y Sentido"]
        LEDS["LED Verde (GPIO 25)\nLED Rojo (GPIO 33)\nLED Azul (GPIO 32)\nBuzzer (GPIO 27)\nBotón Entry/Exit (GPIO 4)"]
    end

    subgraph LOCK_BOX["Etapa Aislada de Cerradura"]
        RLY["Módulo Relé Optoacoplado\n(VCC 5V · IN · COM · NO)"]
        LOCK["Cerradura Solenoide 12V DC\n+ Diodo 1N4007 (Franja a +)"]
    end

    BUCK -.->|"5.00V a VIN (solo sin USB)"| ESP
    BUCK -->|"5.00V a VCC"| RLY
    PSU -->|"+12V directo a COM"| RLY
    RLY -->|"Borne NO (+12V conmutado)"| LOCK
    ESP -->|"3V3 + VSPI (GPIO 5,18,23,19,22)"| RC
    ESP -->|"GPIO 25, 33, 32, 27, 4"| LEDS
    ESP -->|"GPIO 26 -> IN"| RLY
```

#### Esquema rápido en texto para verificación en mesa de trabajo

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
   |  ESP32 DevKit V1 |------->| IN (GPIO26) |                   |      [ 12V DC  ]   |
   |  (ESP-WROOM-32)  |        | GND         |                   +---------+          |
   |                  |        +------+------+                             |          |
   |  3V3     GPIO5  -+---+           |                                   (-)         |
   |  GPIO18  GPIO23  |   |           +-----------------+------------------+----------+
   |  GPIO19  GPIO22  |   |                             |
   +---+--------+-----+   v                             v
       |        +---> [ MFRC522 (RC522) 3.3V ]     [ TIERRA COMÚN (GND UNIFICADO) ]
       +------------> [ LEDs (25,33,32) + Buzzer (27) + Botón (4) ]
```

### 3.4 Procedimiento de ensamblaje seguro paso a paso

1. **Ajustar el Buck `LM2596` desconectado de todo:** conecta solo la fuente de 12 V a `IN+`/`IN-` del Buck, mide la salida con multímetro y calibra exactamente **5.00 V ± 0.05 V**. Desconecta la fuente.
2. **Validar el ESP32 solo por USB:** conecta el ESP32 desnudo a la computadora mediante un cable USB de datos, confirma que aparezca el puerto `COM` en Windows (`CP2102` o `CH340`) y que el regulador `AMS1117` se mantenga frío. Desconecta el USB.
3. **Cablear el lector RC522 al bus VSPI (`GPIO 5, 18, 23, 19, 22`):** verifica que la tira de pines del RC522 esté soldada. Une `3.3V` del RC522 al pin `3V3` del ESP32 y `GND` a `GND` con cables cortos (`< 15 cm`), colocando el capacitor cerámico de `100 nF` entre `3.3V` y `GND` junto al lector.
4. **Conectar indicadores y botón:** instala resistencias de 220–330 Ω en serie con el LED Verde (`GPIO 25`), LED Rojo (`GPIO 33`) y LED Azul (`GPIO 32`), el buzzer activo en `GPIO 27` y el pulsador/selector de sentido entre `GPIO 4` y `GND`.
5. **Conectar la entrada lógica del relé:** une `GPIO 26` a `IN` del módulo de relé, `OUT+` (`5.00 V`) del Buck a `VCC` del relé, y `OUT-` del Buck tanto a `GND` del relé como al `GND` del ESP32.
6. **Cablear la cerradura de 12 V con su diodo `1N4007`:** fuera de la protoboard, lleva `+12 V` al borne `COM` del relé y del borne `NO` al positivo de la cerradura (*Fail-Secure*; usar `NC` si es electroimán *Fail-Safe*). Conecta el negativo de la cerradura a `GND` de la fuente de 12 V y atornilla en paralelo el diodo **`1N4007`** (**franja plateada hacia `+12 V`**).
7. **Verificación final antes de energizar:** comprueba con el multímetro que no exista continuidad entre `3V3` y `GND` ni entre `5V` y `GND`. Durante las pruebas conectado por USB a tu laptop, mantén el pin `VIN` del ESP32 desconectado del Buck.

---

## 4. Preparación Paso a Paso del Lado de la API y Consola Web

### 4.1 Configuración del servidor API (`apps/api`)

#### Escenario A: Pruebas en Red Local (LAN con PC de desarrollo)

1. Copia `.env.example` a `.env` en la raíz del monorepo y completa tus credenciales de PostgreSQL/Supabase:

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

   > **Nota sobre `CORS_ORIGIN`:** El middleware `cors` solo aplica a navegadores web (`apps/admin`). Las peticiones HTTP directas desde el ESP32 no envían cabecera `Origin`, por lo que **no son bloqueadas por CORS**.

2. Genera el cliente Prisma e inicia la API:

   ```bash
   npm install
   npm run prisma:generate
   npm run dev
   ```

3. **Obtén la dirección IPv4 LAN de tu computadora** (en el código del ESP32 **jamás** uses `localhost` ni `127.0.0.1` porque apuntaría al propio microcontrolador):

   ```powershell
   Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Ethernet' } | Select-Object InterfaceAlias, IPAddress
   ```

4. **Abre el puerto TCP `3000` en el Firewall de Windows** (PowerShell como Administrador):

   ```powershell
   New-NetFirewallRule -DisplayName "SCAccess API Dev 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   ```

#### Escenario B: Pruebas contra API Desplegada en Render (`HTTPS`)

- URL Base de producción/QA: `https://scaccess-api.onrender.com/api/v1`.
- En el plan **Render Free**, el servicio entra en suspensión tras 15 minutos sin actividad (*cold start* de 12 a 30 segundos). El firmware gestiona este despertar en segundo plano desde el **Core 0** con *timeout* de 35 s sin afectar la apertura local en puerta.

---

### 4.2 Orden estricto de aprovisionamiento de datos (Consola Web o API)

> [!IMPORTANT]
> **Regla crítica del generador de sincronización (`buildDeviceSyncPayload`):**  
> En `apps/api/src/modules/device-sync/device-sync.service.ts`, la API arma el paquete offline filtrando las **áreas activas asignadas al controlador** y consultando únicamente los **permisos vigentes (`revokedAt: null`) de empleados activos (`status: 'active'`)**.  
> Por ello, **si creas el empleado y registras su tarjeta RFID pero aún no le otorgas permiso sobre el área del dispositivo, la tarjeta NO bajará en `GET .../sync`** y el ESP32 denegará con `card_unknown`. Ejecuta siempre estos 6 pasos en orden:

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

Copia el `"id"` devuelto (UUID v4, ej. `b56485d7-1826-435a-b242-701750f87da5`) para configurarlo como `PRIMARY_AREA_ID`.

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

Usa el **Sketch de Diagnóstico** (Sección 6.2) para leer el UID hexadecimal real de cada tarjeta en el Monitor Serie (ej. `04A1B2C3D4E5F6` o `A1B2C3D4`) y regístrala en **Tarjetas RFID -> Registrar tarjeta** o vía REST:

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

- El servidor aplica `normalizeCardUid`: elimina espacios, guiones y dos puntos, convierte a mayúsculas y exige **8 a 32 caracteres hexadecimales con longitud par**.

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

> Para acceso 24/7 sin restricción horaria, envía `"schedule": null`. Si defines `validTo`, la API valida un máximo de 5 años hacia el futuro.

#### Paso 5 — Registrar el Controlador ESP32 y asignarle el Área (`admin`)

Desde la vista de **Controladores** en la consola web (**Nuevo controlador**) o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/access-devices \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "deviceCode": "ESP32-LAB-01",
    "name": "Controlador Puerta Laboratorio",
    "location": "Edificio Docencia 2 - Puerta Norte",
    "hardwareModel": "ESP32-WROOM-32",
    "firmwareVersion": "1.0.0",
    "status": "active",
    "areaIds": ["<AREA_UUID>"]
  }'
```

#### Paso 6 — Emitir la Credencial del Dispositivo (`admin`)

Desde la fila del controlador (**Emitir credencial**) o vía REST:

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
> **Copia y resguarda el valor de `"token"` en ese instante.** PostgreSQL solo almacena el hash SHA-256 del secreto (`secretHash`). Si se extravía, deberás emitir una credencial nueva y revocar la anterior (`POST /api/v1/access-devices/{id}/credentials/{credentialId}/revoke`).

---

### 4.3 Prueba de humo desde PowerShell antes de cargar el firmware

Verifica desde tu PC que la credencial y el paquete de sincronización respondan correctamente antes de flashear el ESP32:

```powershell
$API   = "http://localhost:3000/api/v1"          # O "https://scaccess-api.onrender.com/api/v1"
$CODE  = "ESP32-LAB-01"
$TOKEN = "devtok_1f0c8a92b4e17d33.<PEGAR_SECRETO_AQUI>"

# 1. Salud del backend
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
        firmwareVersion = "1.0.0"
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
| `events` (Array) | Mínimo `1`, máximo `500` eventos; cuerpo HTTP total `<= 1 MB` | Lotes de `20` eventos en el ESP32 | Enviar `events: []` vacío (`400`) o agotar la SRAM del ESP32 con lotes enormes. |

### 5.2 Matriz obligatoria de coherencia `(decision, reasonCode)`

La función `isDecisionReasonCoherent` del servidor evalúa cada evento individualmente sin abortar el resto del lote:

- `decision == "granted"` **solo** admite `reasonCode == "allowed"` y requiere que la tarjeta exista en PostgreSQL.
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
- `"hardwareModel"`: `"ESP32-WROOM-32"`.
- `"rssi"`: intensidad Wi-Fi en `dBm` (`WiFi.RSSI()`).
- `"offline"`: `true` / `false` indicando si se validó sin Internet.
- `"firmwareVersion"` y `"configVersion"`: trazabilidad exacta de versión de firmware y catálogo local.
- `"simulated"`: `false` y `"latencyMs"`: milisegundos de evaluación local.

---

## 6. Entorno de Desarrollo y Código Completo del Dispositivo (ESP32)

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

Contenido de `platformio.ini`:

```ini
[env:esp32dev]
platform = espressif32 @ ^6.9.0
board = esp32dev
framework = arduino
monitor_speed = 115200
upload_speed = 460800
board_build.filesystem = littlefs

build_flags =
  -DCORE_DEBUG_LEVEL=1

lib_deps =
  miguelbalboa/MFRC522 @ ^1.4.11
  bblanchon/ArduinoJson @ ^7.2.1
```

#### Opción B: Arduino IDE 2.x

1. **Instala el controlador USB-Serie en Windows** según el integrado cercano al conector USB de tu placa ESP32:
   - Si indica **`CP2102` (cuadrado):** instala *Silicon Labs CP210x Universal Windows Driver*.
   - Si indica **`CH340C` / `CH340G` / `CH9102` (rectangular):** instala el controlador *WCH CH341SER*.
2. En **Archivo -> Preferencias -> URLs adicionales de gestor de tarjetas**, agrega:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. En **Gestor de tarjetas**, instala **esp32 by Espressif Systems**.
4. Selecciona en **Herramientas -> Placa**: **`ESP32 Dev Module`** (o `DOIT ESP32 DEVKIT V1`) y configura:
   - **Upload Speed:** `460800` (o `115200` si el cable USB es largo).
   - **Flash Frequency:** `80MHz`.
   - **Partition Scheme:** `Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)` (compatible con `LittleFS`).
5. En **Gestor de bibliotecas**, instala **MFRC522** (`>= 1.4.11`) y **ArduinoJson** (`>= 7.2.1`, **v7 obligatorio**).
6. **Nota al subir el programa:** si la terminal muestra `Connecting........_____`, mantén presionado el botón **`BOOT`** del ESP32 durante 2 segundos hasta que inicie `Writing at 0x00010000...` y suéltalo.

---

### 6.2 Etapa 1 — Sketch de Diagnóstico Eléctrico y Escáner de UID

Carga este sketch **primero** (conectando el ESP32 solo por USB y sin la fuente de 12 V para validar RC522 y LEDs sin riesgo eléctrico) a fin de comprobar el bus VSPI y obtener los UIDs hexadecimales normalizados de tus tarjetas MIFARE:

```cpp
#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>

// Pinout seguro VSPI para ESP32 (ESP-WROOM-32 / DevKit V1) — Ver Tabla 3.2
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
constexpr uint8_t PIN_DIR_BTN   = 4;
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
  Serial.println("\n=== DIAGNOSTICO DE HARDWARE ACCESA [ESP32 VSPI + RC522] ===");
  Serial.printf("Pines VSPI -> SS:%u SCK:%u MOSI:%u MISO:%u RST:%u | Rele:%u\n",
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

  // Inicializacion del bus VSPI del ESP32
  Serial.println("[2/3] Inicializando bus VSPI y lector MFRC522...");
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  delay(50);

  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  Serial.printf("[3/3] Registro VersionReg MFRC522: 0x%02X\n", version);

  if (version == 0x00 || version == 0xFF) {
    Serial.println("[ERROR CRITICO] Sin comunicacion SPI con el RC522 (0x00/0xFF).");
    Serial.println(" -> Revisa soldaduras, 3.3V exactos, GND comun y cruce MOSI(23)/MISO(19).");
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
// 1. RED WI-FI (BANDA 2.4 GHz WPA2-PSK OBLIGATORIA; EL ESP32 NO SOPORTA 5 GHz)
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

// Modelo y version reportados en metadata
constexpr const char* HARDWARE_MODEL   = "ESP32-WROOM-32";
constexpr const char* FIRMWARE_VERSION = "1.0.0";

// ============================================================================
// 3. ZONA HORARIA Y SERVIDORES NTP
// ============================================================================
constexpr const char* POSIX_TIMEZONE = "PST8PDT,M3.2.0,M11.1.0"; // America/Tijuana
constexpr const char* NTP_SERVER_1   = "pool.ntp.org";
constexpr const char* NTP_SERVER_2   = "time.nist.gov";

// ============================================================================
// 4. PINOUT FISICO EN ESP32 (ESP-WROOM-32 / DEVKIT V1) — VER TABLA 3.2
// ============================================================================
constexpr uint8_t PIN_RFID_SS        = 5;
constexpr uint8_t PIN_RFID_RST       = 22;
constexpr uint8_t PIN_SPI_SCK        = 18;
constexpr uint8_t PIN_SPI_MOSI       = 23;
constexpr uint8_t PIN_SPI_MISO       = 19;

constexpr uint8_t PIN_RELAY          = 26;
constexpr bool    RELAY_ACTIVE_HIGH  = true;   // false si el modulo rele activa en LOW

constexpr uint8_t PIN_LED_GREEN      = 25;
constexpr uint8_t PIN_LED_RED        = 33;
constexpr uint8_t PIN_LED_BLUE       = 32;
constexpr uint8_t PIN_BUZZER         = 27;
constexpr uint8_t PIN_DIRECTION_BTN  = 4;      // HIGH = "entry", LOW = "exit"

// ============================================================================
// 5. TEMPORIZACION Y LIMITES OPERATIVOS (OPTIMIZADOS PARA 520 KB SRAM)
// ============================================================================
constexpr uint32_t DOOR_UNLOCK_MS          = 3000;   // Apertura de cerradura (3 s)
constexpr uint32_t CARD_COOLDOWN_MS        = 2500;   // Antirrebote por UID
constexpr uint32_t SYNC_INTERVAL_MS        = 45000;  // Descarga GET /sync cada 45 s
constexpr uint32_t EVENT_FLUSH_INTERVAL_MS = 10000;  // Revision de cola cada 10 s
constexpr uint32_t HTTP_TIMEOUT_MS         = 35000;  // Soporta cold start de Render (~30 s)
constexpr uint32_t WARM_API_WINDOW_MS      = 600000; // Omite pre-ping /health si respondio < 10m
constexpr size_t   MAX_EVENTS_PER_BATCH    = 20;     // Protege la SRAM durante cifrado TLS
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
// CLIENTE HTTP/HTTPS OPTIMIZADO PARA LA SRAM DEL ESP32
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

// Hace pre-ping a /health solo cuando la API podria estar suspendida (ahorra SRAM TLS)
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
    gLastApiSuccessMs = 0;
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

  // Stack de 10 KB en Core 0 para mbedTLS + HTTPClient en ESP32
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

Ejecuta estas 6 pruebas en orden (iniciando solo por USB antes de energizar la etapa de 12 V):

| # | Prueba | Acción a Realizar | Resultado Esperado en Hardware y Sistema |
| :---: | :--- | :--- | :--- |
| **1** | **Diagnóstico en seco (solo USB)** | Conecta únicamente ESP32 + RC522 + LEDs por USB (sin fuente de 12 V) y corre el Sketch 6.2. | Imprime `=== DIAGNOSTICO DE HARDWARE ACCESA [ESP32 VSPI + RC522] ===` y `VersionReg: 0x91` o `0x92`. Al pasar tarjetas imprime su `cardUid` par en mayúsculas. |
| **2** | **Arranque y Primera Sincronización** | Carga el firmware 6.3 con `DEVICE_TOKEN` y Wi-Fi 2.4 GHz configurados. | Imprime `[NTP] Reloj sincronizado`, `[SYNC] 200 OK` y luego `[SYNC] 304 Not Modified`. En la consola web pasa a **En línea**. |
| **3** | **Acceso Concedido (`entry` y `exit`)** | Presenta una tarjeta activa con permiso vigente (`GPIO 4` libre = `entry`, presionado a `GND` = `exit`). | Relé abre `3 s`, LED verde, `1 beep`. El evento aparece en **Bitácora**, actualiza presencia en el **Croquis de Áreas** y se refleja en la **App Móvil**. |
| **4** | **Tarjeta No Registrada (`card_unknown`)** | Acerca un llavero MIFARE no dado de alta. | Relé cerrado, LED rojo, `3 beeps`. Se registra en bitácora como `denied` / `card_unknown` con `employeeId: null`. |
| **5** | **Operación Offline-First Real** | **Apaga el hotspot Wi-Fi**. Pasa 1 tarjeta válida y 1 desconocida. Luego **enciende el Wi-Fi**. | Sin red, abre en `< 35 ms` y el **LED Azul queda encendido fijo** (`cola=2`). Al reconectar sube el lote con `metadata.offline: true` y preserva la diferencia entre `occurredAt` y `receivedAt`. |
| **6** | **Bloqueo Remoto y Corte Eléctrico** | Bloquea la tarjeta en la consola web (`blocked`), espera `<= 45 s` y vuelve a pasarla. | El ESP32 recibe `200 OK`, recarga `/config.json` y ahora **deniega** con `card_blocked`. Si desenergizas con eventos en cola, `LittleFS` los conserva al reencender. |

---

## 8. Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)

### 8.1 Fallas Eléctricas, de Pines y Carga en el ESP32 (`ESP-WROOM-32`)

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| El regulador `AMS1117` o el módulo ESP32 **se calienta de inmediato al conectar** | 1. El Buck `LM2596` entrega `> 5.5 V` sin calibrar.<br>2. Conflicto por conectar `VIN` externo y cable USB a la vez.<br>3. Corto entre `3V3` y `GND` o `+12 V` tocando un pin. | **Desconecta la alimentación de inmediato.** Verifica con multímetro que el Buck entregue `5.00 V`, desconecta `VIN` mientras uses USB, y mantén `+12 V` fuera de la protoboard. |
| Reinicio infinito (`flash read err, 1000` o `IllegalInstruction`) | Conectaste cables en **`GPIO 6..11`** (Flash interna del `ESP-WROOM-32`) o un periférico mantiene **`GPIO 12`** en `HIGH` al encender. | Deja completamente libres **`GPIO 6..12`**. Conecta el RC522 exclusivamente en el bus **VSPI (`GPIO 5, 18, 23, 19, 22`)** de la Tabla 3.2. |
| Windows no muestra ningún puerto `COM` al conectar el ESP32 | Falta el driver del chip puente USB-Serie (`CP2102` o `CH340`) o el cable USB es solo de carga. | Revisa la matrícula del chip junto al puerto USB de tu ESP32, instala el controlador **Silicon Labs CP210x** o **WCH CH340** y usa un cable USB con líneas de datos. |
| PlatformIO / Arduino se queda en `Connecting........_____` (*Timed out waiting for packet header*) | El circuito auto-reset (`DTR`/`RTS`) de algunas placas `ESP32 DevKit V1` requiere asistencia manual para entrar al bootloader. | Cuando aparezca `Connecting...`, **mantén presionado el botón `BOOT`** del ESP32 hasta ver `Writing at 0x00010000...` y suéltalo. *(Opcional: capacitor de `10 µF` entre `EN` y `GND`).* |
| Mensaje `Brownout detector was triggered` al iniciar `WiFi.begin()` | El pico de consumo del radio Wi-Fi (`~350 mA`) provoca caída de tensión en cables USB largos o delgados. | Usa un cable USB corto de buena sección, conecta a un puerto trasero de PC y añade el capacitor electrolítico de **`100 µF`** entre `3V3` y `GND`. |
| Monitor Serie muestra `VersionReg: 0x00` o `0xFF` en el RC522 | Pines del RC522 sin soldar, cruce `MOSI(23)`/`MISO(19)` o módulo RC522 dañado previamente por sobretensión. | Suelda la tira de pines, verifica continuidad pin a pin y mide resistencia entre `3.3V` y `GND` del RC522 desconectado (si mide `< 100 Ω`, reemplaza el módulo RC522). |
| El ESP32 se reinicia cuando la cerradura de 12 V se activa o desactiva | Falta el diodo *flyback* `1N4007` en la bobina o ruido electromagnético acoplado al bus SPI. | Instala el diodo **`1N4007`** (franja plateada hacia `+12 V`) en las terminales de la cerradura y separa los cables de 12 V al menos 10 cm de los cables SPI. |
| Acercas una tarjeta RFID y ni siquiera el diagnóstico la detecta | Credencial de **125 kHz (`EM4100` / `TK4100`)** incompatible con el lector RC522 de **13.56 MHz**. | Usa únicamente tarjetas o llaveros **MIFARE 13.56 MHz (`ISO 14443-3A`)**. |
| Conectaste un botón o LED en `GPIO 34, 35, 36 o 39` y no funciona | Esos 4 pines del ESP32 son **solo entrada (`GPI`)**: carecen de salida digital y de `INPUT_PULLUP`. | Usa únicamente los GPIOs bidireccionales de la Tabla 3.2 (`GPIO 4, 25, 26, 27, 32, 33`). |

---

### 8.2 Problemas de Conectividad Wi-Fi, Red Universitaria, NTP y HTTPS

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| `[WIFI] Desconectado` permanente con SSID y clave correctos | Red exclusivamente **5 GHz** o red empresarial (`eduroam` / WPA2-Enterprise / Portal Cautivo en campus UTT). | El radio del ESP32 opera **únicamente en 2.4 GHz WPA2-PSK**. Configura un *Hotspot* en banda **2.4 GHz (Máxima compatibilidad)**. |
| Conectado al Wi-Fi, pero `HTTP -1` hacia la API local | 1. `localhost` en `API_BASE_URL`.<br>2. Firewall de Windows bloqueando TCP `3000`.<br>3. *AP Isolation* en el router. | Coloca la IPv4 LAN de tu PC (`http://192.168.x.x:3000/api/v1`), habilita la regla TCP `3000` en el Firewall y configura la red como **Privada**. |
| Primera sincronización tarda ~25 s contra Render | **Cold Start de Render Free** tras 15 minutos de inactividad. | El firmware usa `HTTP_TIMEOUT_MS = 35000` en el Core 0 sin bloquear la puerta. Para demostraciones, abre `/api/v1/health` 2 minutos antes. |
| Error SSL/TLS o reinicio por falta de memoria (`heap`) en HTTPS | Abrir múltiples sesiones `WiFiClientSecure` simultáneas agota los 520 KB de SRAM del ESP32 (`~40 KB` por sesión TLS). | El firmware abre **una sola conexión TLS a la vez**, limita `MAX_EVENTS_PER_BATCH = 20` y omite `/health` redundante cuando la API respondió recientemente. |

---

### 8.3 Errores HTTP y Rechazos de Contrato del Lado de la API

| Código / Respuesta de la API | Mensaje o Código Interno | Causa Exacta en el Backend (`apps/api`) | Cómo Corregirlo |
| :--- | :--- | :--- | :--- |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceSequence` | Enviado como entero (`1`) en vez de string (`"1"`). | Serializar siempre `deviceSequence` como cadena numérica entre comillas. |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceEpoch` | String que no cumple formato UUID (`"boot-01"`). | Mantener `generateUuidV4()` del firmware (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`). |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `occurredAt` | Fecha sin sufijo `Z` ni zona horaria. | Formatear siempre en UTC terminado en `Z` (`getUtcIsoTimestamp()`). |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `areaId` | Se envió el código corto (`"LAB_ELECTRONICS"`) en vez del UUID. | Colocar el UUID real del área en `PRIMARY_AREA_ID`. |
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

- [ ] Resistencia entre `3.3V` y `GND` del módulo **RC522** verificada con multímetro (`> 1 kΩ`, sin cortocircuito previo) y tira de pines soldada.
- [ ] Regulador Buck calibrado en vacío a **5.00 V DC exactos**, cables de `+12 V` **fuera de la protoboard**, y pin `VIN` desconectado mientras el ESP32 esté conectado por USB a la laptop.
- [ ] Cableado del **ESP32 (`ESP-WROOM-32`)** en bus **VSPI (`GPIO 5, 18, 23, 19, 22`)** y relé en **`GPIO 26`**, dejando libres **`GPIO 6..12`** y **`GPIO 34..39`**.
- [ ] Diodo **`1N4007`** instalado sobre la cerradura de 12 V (franja plateada hacia `+12 V`).
- [ ] Área activa, Empleado activo, Tarjeta RFID activa y Permiso vigente dados de alta en la consola web **Accesa**, y `DEVICE_TOKEN` copiado en `config.h`.
- [ ] Hotspot Wi-Fi en **2.4 GHz** y `/api/v1/health` despierto 2 minutos antes de la demostración.

---

## Referencias Cruzadas del Repositorio

- [Diagrama Eléctrico Vectorial (`docs/esp32-wiring-diagram.svg`)](esp32-wiring-diagram.svg)
- [Arquitectura del Sistema (`docs/ARCHITECTURE.md`)](ARCHITECTURE.md)
- [Contratos HTTP `/api/v1` (`docs/API-CONTRACTS.md`)](API-CONTRACTS.md)
- [Modelo de Base de Datos (`docs/DATABASE.md`)](DATABASE.md)
- [Guía de Desarrollo y Despliegue (`docs/DEVELOPMENT.md`)](DEVELOPMENT.md)
- [Catálogo de Datos QA (`docs/QA-TEST-DATA.md`)](QA-TEST-DATA.md)
- [ADR-0006: Offline-first solo en el controlador físico (`docs/adr/0006-edge-offline-first.md`)](adr/0006-edge-offline-first.md)
- [ADR-0009: Autenticación de dispositivos físicos (`docs/adr/0009-device-authentication.md`)](adr/0009-device-authentication.md)
- [ADR-0010: Sincronización offline e idempotencia (`docs/adr/0010-offline-sync-and-idempotency.md`)](adr/0010-offline-sync-and-idempotency.md)
