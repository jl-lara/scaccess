# Guía Detallada de Conexión de Hardware con la API y el Sistema (ESP32-S3 + RC522)

**Proyecto:** Sistema de Control de Acceso (**Accesa / SCAccess**)  
**Institución:** Universidad Tecnológica de Tijuana (UTT)  
**Alcance:** Ensamblaje eléctrico paso a paso, preparación del backend (`/api/v1`) y consola web, firmware completo offline-first en C++ para ESP32-S3, protocolo de pruebas integrales y catálogo exhaustivo de solución de problemas.

---

## Tabla de Contenidos

1. [Arquitectura de Integración Hardware–API (Offline-First)](#1-arquitectura-de-integración-hardwareapi-offline-first)
2. [Lista de Materiales (BOM) y Especificaciones Eléctricas](#2-lista-de-materiales-bom-y-especificaciones-eléctricas)
3. [Conexión Física Paso a Paso (Pinout y Diagrama Eléctrico)](#3-conexión-física-paso-a-paso-pinout-y-diagrama-eléctrico)
4. [Preparación Paso a Paso del Lado de la API y Consola Web](#4-preparación-paso-a-paso-del-lado-de-la-api-y-consola-web)
5. [Contratos Técnicos y Reglas de Negocio para el Firmware](#5-contratos-técnicos-y-reglas-de-negocio-para-el-firmware)
6. [Entorno de Desarrollo y Código Completo del Dispositivo (ESP32-S3)](#6-entorno-de-desarrollo-y-código-completo-del-dispositivo-esp32-s3)
7. [Protocolo de Pruebas Paso a Paso (End-to-End y Offline)](#7-protocolo-de-pruebas-paso-a-paso-end-to-end-y-offline)
8. [Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)](#8-catálogo-exhaustivo-de-posibles-problemas-y-soluciones-troubleshooting)
9. [Lista Rápida de Verificación Pre-Demo / Pre-Producción](#9-lista-rápida-de-verificación-pre-demo--pre-producción)

---

## 1. Arquitectura de Integración Hardware–API (Offline-First)

Conforme a [ARCHITECTURE.md](ARCHITECTURE.md) y [ADR-0006](adr/0006-edge-offline-first.md), **únicamente el controlador físico ESP32-S3 opera bajo un modelo *offline-first***. Ni la consola web administrativa (`apps/admin`) ni la aplicación móvil (`apps/mobile`) almacenan catálogos para decidir accesos; el controlador físico toma el 100 % de las decisiones en puerta usando su memoria local y sincroniza de manera asíncrona con el monolito modular (`apps/api`).

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Consola Web (Admin)
    participant API as Backend API (/api/v1)
    participant DB as Supabase PostgreSQL
    participant Core0 as ESP32-S3 Core 0 (Red/Sync)
    participant Core1 as ESP32-S3 Core 1 (RFID/Puerta)
    participant RFID as Lector RC522 + Cerradura

    Admin->>API: Alta de Área, Empleado, Tarjeta y Permiso
    API->>DB: Guarda registros + incrementa configVersion
    Admin->>API: POST /access-devices + POST /credentials
    API-->>Admin: Token único: devtok_<id>.<secret> (una sola vez)

    loop Sincronización periódica no bloqueante (cada 30-60 s)
        Core0->>API: GET /api/v1/health (despierta cold start)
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
        Core0->>API: POST /devices/{deviceCode}/events/sync (lote 1..50)
        API->>DB: INSERT idempotente UNIQUE(device_id, client_event_id)
        API-->>Core0: { accepted: [...], duplicated: [...], rejected: [...] }
        Core0->>Core0: Purga accepted/duplicated; aísla rejected
    end
```

### Separación de responsabilidades en los dos núcleos del ESP32-S3

El microcontrolador **ESP32-S3** posee dos núcleos Xtensa LX7 a 240 MHz. El diseño recomendado en esta guía divide el trabajo en dos hilos mediante FreeRTOS:

- **Core 1 (Tiempo Real en Puerta):** atiende exclusivamente el bus SPI del lector **RC522**, valida permisos en memoria RAM, acciona el relé de la cerradura con temporizador no bloqueante (`millis()`), controla LEDs/buzzer y registra cada lectura en `LittleFS`. Tiempo de respuesta típico: **15 a 35 ms**.
- **Core 0 (Sincronización y Red):** gestiona la conexión Wi-Fi 2.4 GHz, sincronización de reloj NTP, despertar de instancia en Render Free (`GET /api/v1/health`), descarga diferencial de configuración (`GET .../sync`) y envío por lotes de eventos (`POST .../events/sync`). Así, incluso si el servidor tarda 25 segundos en despertar de un *cold start*, **la puerta jamás se congela**.

---

## 2. Lista de Materiales (BOM) y Especificaciones Eléctricas

| Componente | Modelo Recomendado | Cant. | Voltaje Operativo | Función en el Sistema |
| :--- | :--- | :---: | :--- | :--- |
| **Microcontrolador** | `ESP32-S3-DevKitC-1` (N8R2 o N16R8, 8/16 MB Flash) | 1 | Lógica **3.3 V** (alimentación USB o 5 V en pin `5V`/`VIN`) | Procesamiento dual-core, Wi-Fi 2.4 GHz, pila TLS, almacenamiento `LittleFS` y `NVS`. |
| **Lector RFID** | `MFRC522` (`RC522`) 13.56 MHz | 1 | **3.3 V DC estrictos** (pines SPI tolerantes a 3.3 V) | Lectura del UID de credenciales ISO/IEC 14443A (MIFARE Classic 1K / Ultralight / NTAG). |
| **Credenciales RFID** | Tarjetas o llaveros MIFARE 13.56 MHz | 3+ | Pasivas (RF) | Identificación física de empleados (UID de 4 o 7 bytes). **No usar tarjetas de 125 kHz**. |
| **Módulo de Relé** | Relé de 1 canal **optoacoplado** (disparo 3.3 V) | 1 | VCC lógica 5 V, entrada `IN` compatible 3.3 V | Aísla galvánicamente la etapa lógica del ESP32-S3 respecto a la potencia de 12 V. |
| **Cerradura Eléctrica** | Solenoide 12 V DC (*Fail-Secure*) o electroimán | 1 | **12 V DC** (0.5 A – 1.2 A) | Actuador físico de apertura de puerta o torniquete. |
| **Diodo de Protección** | Rectificador `1N4007` (o Schottky `1N5819`) | 1 | 1000 V / 1 A | Diodo *flyback* en antiparalelo sobre la cerradura para absorber picos inductivos. |
| **Indicadores Visuales** | LED Verde + LED Rojo + LED Azul (5 mm) | 3 | ~2.0–3.2 V DC | Verde: `granted`; Rojo: `denied`; Azul: sincronizando / eventos pendientes offline. |
| **Resistencias** | 220 Ω o 330 Ω (1/4 W) | 3 | — | Limitación de corriente para proteger los GPIOs del ESP32-S3 (< 10 mA por pin). |
| **Indicador Acústico** | Buzzer activo de 3.3 V (o pasivo con transistor) | 1 | **3.3 V DC** (< 25 mA) | Retroalimentación sonora inmediata al presentar tarjeta. |
| **Botón Selector / Salida** | Pulsador momentáneo o switch SPST | 1 | 3.3 V (`INPUT_PULLUP` interno) | Alterna o dispara sentido `entry` / `exit` para el Croquis de Áreas en vivo. |
| **Reloj RTC (Opcional)** | Módulo `DS3231` I2C con pila `CR2032` | 1 | **3.3 V DC** | Mantiene `occurredAt` exacto si el equipo arranca durante un apagón sin Internet/NTP. |
| **Fuente Principal** | Eliminador regulado 12 V DC @ 2 A – 3 A | 1 | Entrada 110–220 V AC / Salida 12 V DC | Alimenta la cerradura y el regulador reductor del controlador. |
| **Regulador Reductor** | Convertidor Buck DC-DC `LM2596` o `MP1584` | 1 | Entrada 12 V DC -> Salida ajustada a **5.0 V DC** | Alimenta el pin `5V` del ESP32-S3 y el `VCC` del módulo de relé sin calentar reguladores. |
| **Capacitores Filtro** | 1× Electrolítico `100 µF` (16 V+) + 1× Cerámico `100 nF` | 2 | — | Desacoplo cerca de `3V3`/`GND` del RC522 para eliminar ruido RF y caídas de tensión. |

> [!CAUTION]
> **Peligro de daño irreversible en el lector RC522:** El pin `3.3V` (`VCC`) del módulo MFRC522 **jamás debe conectarse a 5 V**. Aunque los pines de datos soportan niveles de 3.3 V del ESP32-S3, alimentar `VCC` con 5 V quema el integrado MFRC522 en segundos. Verifica el voltaje del regulador Buck con un multímetro **antes** de conectar el ESP32-S3.

---

## 3. Conexión Física Paso a Paso (Pinout y Diagrama Eléctrico)

### 3.1 Selección segura de pines en el ESP32-S3

El chip **ESP32-S3** tiene restricciones específicas que difieren del ESP32 clásico:

- **Prohibidos (Strapping Pins):** `GPIO0`, `GPIO3`, `GPIO45` y `GPIO46` alteran el modo de arranque y el voltaje del bus Flash interno si tienen cargas al encender.
- **Reservados para USB Nativo / JTAG:** `GPIO19` (`USB_D-`) y `GPIO20` (`USB_D+`).
- **Reservados para Flash / Octal PSRAM:** `GPIO26` a `GPIO37` no deben usarse (en placas `N16R8` provocan reinicios inmediatos `Guru Meditation Error: Cache disabled but cached memory region accessed`).
- **Reservados para UART0 (Monitor Serie):** `GPIO43` (`TX0`) y `GPIO44` (`RX0`).

La siguiente asignación utiliza exclusivamente pines seguros del bus **FSPI** nativo y GPIOs libres de propósito general:

### 3.2 Tabla maestra de conexiones (ESP32-S3 <-> Periféricos)

| Módulo / Periférico | Pin en el Módulo | Pin en ESP32-S3 | Función / Notas Técnicas |
| :--- | :--- | :--- | :--- |
| **RFID RC522** | `SDA` (`SS` / `CS`) | **`GPIO 10`** | Selección de esclavo SPI (`Chip Select`). |
| **RFID RC522** | `SCK` | **`GPIO 12`** | Reloj del bus SPI (`FSPI CLK`). |
| **RFID RC522** | `MOSI` | **`GPIO 11`** | Datos Maestro -> Esclavo (`FSPI MOSI`). |
| **RFID RC522** | `MISO` | **`GPIO 13`** | Datos Esclavo -> Maestro (`FSPI MISO`). |
| **RFID RC522** | `IRQ` | *Sin conectar* | No requerido por la librería `MFRC522` en modo polling. |
| **RFID RC522** | `GND` | **`GND`** | Tierra común con el ESP32-S3 + capacitor `100 nF` a `3V3`. |
| **RFID RC522** | `RST` | **`GPIO 9`** | Reset por hardware del lector RFID. |
| **RFID RC522** | `3.3V` | **`3V3`** | **Estricto 3.3 V DC** (nunca `5V`). |
| **Módulo Relé** | `IN` (Señal) | **`GPIO 14`** | Disparo de apertura (configurable `HIGH` o `LOW` en `config.h`). |
| **Módulo Relé** | `VCC` (`DC+`) | **`5V`** (salida Buck) | Alimentación de la bobina de 5 V del módulo de relé. |
| **Módulo Relé** | `GND` (`DC-`) | **`GND`** | Tierra común. |
| **LED Verde (Acceso)** | Ánodo (`+`) vía 220 Ω | **`GPIO 15`** | Cátodo (`-`) a `GND`. Encendido al conceder acceso. |
| **LED Rojo (Denegado)** | Ánodo (`+`) vía 220 Ω | **`GPIO 16`** | Cátodo (`-`) a `GND`. Encendido al denegar acceso. |
| **LED Azul (Sync/Cola)** | Ánodo (`+`) vía 220 Ω | **`GPIO 17`** | Parpadea al sincronizar; fijo si hay cola offline pendiente. |
| **Buzzer Activo 3.3 V** | Positivo (`+`) | **`GPIO 21`** | Negativo (`-`) a `GND`. Si consume > 20 mA, intercalar NPN `2N2222`. |
| **Selector Entrada/Salida** | Terminal A | **`GPIO 4`** | Terminal B a `GND`. Usa `INPUT_PULLUP` (`HIGH`=`entry`, `LOW`=`exit`). |
| **RTC DS3231 (Opcional)** | `SDA` / `SCL` | **`GPIO 8`** / **`GPIO 18`** | `VCC` a `3V3`, `GND` a `GND`. Bus I2C para hora sin red. |

### 3.3 Diagrama esquemático de potencia y control

```text
+220/110V AC ---> [ Fuente 12V DC / 2A+ ] -----------------------+--------------------+
                         |                                       |                    |
                        (+) 12V                                 (+) 12V               |
                         |                                       |                    |
               [ Buck DC-DC LM2596 ]                     ( Borne COM Relé )           |
               (Ajustado a 5.00 V DC)                     [ Módulo Relé ]             |
                         |                               ( Borne NO  Relé )           |
                        (+) 5.0V                                 |                    |
            +------------+------------+                          +---------+          |
            |                         |                          |         |          |
            v                         v                       (K Cátodo)  (+)         |
     Pin [5V / VIN]              Pin [VCC]                    [1N4007]  [Cerradura]   |
   +------------------+        +-------------+                (A Ánodo) [Solenoide]   |
   |                  |        | Módulo Relé |                   |      [ 12V DC  ]   |
   |  ESP32-S3-DevKit |------->| IN (GPIO14) |                   +---------+          |
   |                  |        | GND         |                             |          |
   |  3V3     GPIO10 -+---+    +------+------+                            (-)         |
   |  GPIO12  GPIO11  |   |           |                                    |          |
   |  GPIO13  GPIO9   |   |           +-----------------+------------------+----------+
   +---+--------+-----+   |                             |
       |        |         v                             v
       |        +---> [ MFRC522 (RC522) 3.3V ]     [ TIERRA COMÚN (GND UNIFICADO) ]
       +------------> [ LEDs + Buzzer + DS3231 ]
```

> [!WARNING]
> **Cómo colocar el diodo *flyback* `1N4007` sin provocar cortocircuito:**
> El diodo lleva una **franja gris/plateada** que indica el **cátodo**. Esa franja **debe ir conectada al cable positivo (`+12 V` que viene del borne `NO` del relé)**, y el extremo sin franja (**ánodo**) va al cable negativo (`GND`) justo en las terminales de la cerradura. Si lo colocas al revés, harás un cortocircuito directo al activarse el relé.

### 3.4 Procedimiento de ensamblaje paso a paso

1. **Calibrar el regulador Buck primero (en vacío):** conecta únicamente la fuente de 12 V a la entrada `IN+`/`IN-` del módulo `LM2596` (sin conectar el ESP32-S3 todavía). Mide `OUT+`/`OUT-` con multímetro y gira el potenciómetro hasta leer **5.00 V ± 0.05 V**. Desconecta la energía.
2. **Soldar y revisar pines del RC522:** la mayoría de módulos MFRC522 vienen con la tira de pines sin soldar. **Nunca los sobrepongas sin soldar**, ya que las falsas conexiones en `SCK`/`MISO` son la causa #1 de lecturas fallidas (`0x00`).
3. **Cablear el bus SPI corto (< 15 cm):** une `GPIO10..13` y `GPIO9` del ESP32-S3 al RC522 con cables Dupont firmes y cortos. Coloca el capacitor de `100 nF` (y opcionalmente `100 µF` respetando polaridad) entre `3.3V` y `GND` lo más cerca posible del RC522.
4. **Conectar indicadores y selector:** instala las resistencias de 220–330 Ω en serie con los tres LEDs (`GPIO15`, `GPIO16`, `GPIO17`), el buzzer en `GPIO21` y el switch/botón de sentido en `GPIO4` hacia `GND`.
5. **Cablear el relé y la cerradura:**
   - Para cerradura **solenoide de pestillo (*Fail-Secure*, cerrada sin energía):** usa los bornes **`COM`** y **`NO`** (*Normally Open*) del relé.
   - Para **chapa magnética (*Fail-Safe*, requiere energía continua para retener):** usa los bornes **`COM`** y **`NC`** (*Normally Closed*) del relé.
   - Instala el diodo `1N4007` en paralelo a los cables de la cerradura (franja hacia `+`).
6. **Unificar tierras (`GND`):** verifica continuidad con el multímetro entre el `GND` de la fuente de 12 V, `OUT-` del Buck, `GND` del ESP32-S3, `GND` del relé y `GND` del RC522.
7. **Verificación previa al encendido:** confirma con el multímetro que no exista continuidad (corto) entre `3V3` y `GND`, ni entre `5V` y `GND`, y que el pin `3.3V` del RC522 vaya exclusivamente a `3V3`.

---

## 4. Preparación Paso a Paso del Lado de la API y Consola Web

Antes de encender el firmware definitivo, el backend y la base de datos deben tener aprovisionada la cadena completa de entidades.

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

   > **Nota sobre `CORS_ORIGIN`:** El middleware `cors` solo restringe navegadores web (`apps/admin`). Las peticiones HTTP directas desde el ESP32-S3 no envían cabecera `Origin`, por lo que **no son bloqueadas por CORS**.

2. Genera el cliente Prisma y arranca la API:

   ```bash
   npm install
   npm run prisma:generate
   npm run dev
   ```

3. **Obtén la IP LAN real de tu computadora** (el ESP32-S3 **no** puede usar `localhost` ni `127.0.0.1` porque apuntaría a sí mismo):

   ```powershell
   # En PowerShell (busca la interfaz Wi-Fi conectada a la misma red 2.4 GHz):
   Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Ethernet' } | Select-Object InterfaceAlias, IPAddress
   ```

   Ejemplo: `http://192.168.1.50:3000/api/v1`.

4. **Permite el puerto TCP `3000` en el Firewall de Windows** (ejecutar en PowerShell como Administrador si el ESP32 da *timeout*):

   ```powershell
   New-NetFirewallRule -DisplayName "SCAccess API Dev 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   ```

#### Escenario B: Pruebas contra API Desplegada en Render (`HTTPS`)

- URL Base de producción/QA: `https://scaccess-api.onrender.com/api/v1` (o tu propio servicio Render).
- En el plan **Render Free**, el contenedor entra en reposo tras 15 minutos sin tráfico (*cold start* de 12 a 30 segundos). El firmware de esta guía realiza automáticamente un `GET /api/v1/health` previo con *timeout* extendido de 35 s en segundo plano sin bloquear lecturas locales.

---

### 4.2 Orden estricto de aprovisionamiento de datos (Consola Web o API)

> [!IMPORTANT]
> **Detalle crítico del generador de sincronización (`buildDeviceSyncPayload`):**  
> En `apps/api/src/modules/device-sync/device-sync.service.ts`, la API construye el paquete offline partiendo de las **áreas activas asignadas al dispositivo** y consultando los **permisos vigentes (`revokedAt: null`) de empleados activos (`status: 'active'`)**.  
> Esto significa que **si registras un empleado y su tarjeta RFID pero olvidas crearle un permiso en el área del dispositivo, esa tarjeta NO aparecerá en el JSON de `GET .../sync`** y el lector responderá `card_unknown`. Sigue siempre estos 6 pasos en orden:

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

Guarda el campo `"id"` devuelto (UUID v4, por ejemplo `b56485d7-1826-435a-b242-701750f87da5`). Este será el `PRIMARY_AREA_ID` del controlador.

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

Guarda el `"id"` del empleado (`<EMPLOYEE_UUID>`).

#### Paso 3 — Leer el UID físico de la tarjeta y registrarla (`admin` u `operator`)

Usa el **Sketch de Diagnóstico** (Sección 6.2) para leer el UID hexadecimal real de tu tarjeta MIFARE en el Monitor Serie (por ejemplo `04A1B2C3D4E5F6` o `A1B2C3D4`). Luego regístrala en **Tarjetas RFID -> Registrar tarjeta** o vía REST:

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

- El servidor ejecuta `normalizeCardUid`: elimina espacios, guiones y dos puntos (`04:a1:b2:c3` -> `04A1B2C3`), convierte a mayúsculas y exige **entre 8 y 32 caracteres hexadecimales con longitud par**.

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

> Si deseas acceso 24/7 sin restricción horaria, envía `"schedule": null` (o créalo desde el modal de la consola web sin fechas límite). Nota: si especificas `validTo`, la API valida que no exceda **5 años** hacia el futuro.

#### Paso 5 — Registrar el Controlador ESP32-S3 y asignarle el Área (`admin`)

Desde **Controladores ESP32-S3 -> Nuevo controlador** o vía REST:

```bash
curl -X POST http://localhost:3000/api/v1/access-devices \
  -H "Authorization: Bearer <SUPABASE_ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "deviceCode": "ESP32-LAB-01",
    "name": "Controlador Puerta Laboratorio",
    "location": "Edificio Docencia 2 - Puerta Norte",
    "hardwareModel": "ESP32-S3",
    "firmwareVersion": "1.0.0",
    "status": "active",
    "areaIds": ["<AREA_UUID>"]
  }'
```

Guarda el `"id"` del dispositivo (`<DEVICE_UUID>`) y su `"deviceCode"` (`ESP32-LAB-01`).

#### Paso 6 — Emitir la Credencial del Dispositivo (`admin`)

Desde la fila del controlador en la consola web (**Emitir credencial**) o vía REST:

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
  "createdAt": "2026-12-01T20:00:00.000Z",
  "expiresAt": null
}
```

> [!IMPORTANT]
> **Guarda el valor de `"token"` inmediatamente.** La base de datos solo almacena el hash SHA-256 de la parte secreta (`secretHash`). Si cierras la ventana sin copiarlo, no es posible recuperarlo: deberás emitir una nueva credencial y revocar la anterior (`POST /api/v1/access-devices/{id}/credentials/{credentialId}/revoke`).

---

### 4.3 Prueba de humo desde terminal antes de cargar el firmware

Nunca depures red y hardware al mismo tiempo sin antes confirmar que el token y el catálogo funcionan desde tu PC. Ejecuta en PowerShell:

```powershell
$API   = "http://localhost:3000/api/v1"          # O "https://scaccess-api.onrender.com/api/v1"
$CODE  = "ESP32-LAB-01"
$TOKEN = "devtok_1f0c8a92b4e17d33.<PEGAR_SECRETO_AQUI>"

# 1. Verificar salud del backend
Invoke-RestMethod "$API/health"

# 2. Probar descarga de configuracion offline (debe devolver areas, employees, credentials y permissions)
$sync = Invoke-RestMethod -Uri "$API/devices/$CODE/sync" -Headers @{ Authorization = "Bearer $TOKEN" }
$sync | ConvertTo-Json -Depth 6

# 3. Probar subida de un evento de prueba idempotente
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
        rssi            = -54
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

Si recibes `"accepted": ["ESP32-LAB-01-smoke-000001"]` (y `"duplicated"` si lo ejecutas por segunda vez), **el lado de la API está 100 % listo**.

---

## 5. Contratos Técnicos y Reglas de Negocio para el Firmware

Para que la API (`apps/api`) nunca rechace lotes del ESP32-S3, el firmware debe respetar estrictamente las validaciones implementadas en `deviceAuth.ts`, `device-sync.schemas.ts` y `device-sync.service.ts`:

### 5.1 Reglas de formato de campos (Validación Zod en el servidor)

| Campo JSON | Regla Exacta en el Backend (`Zod`) | Ejemplo Válido | Error Común que Causa `400 VALIDATION_ERROR` |
| :--- | :--- | :--- | :--- |
| `Authorization` (Header) | `Bearer <tokenId>.<secret>` con punto separador | `Bearer devtok_1f0c...9f8e` | Enviar solo `tokenId` o sin la palabra `Bearer `. |
| `deviceId` (URL y Body) | `string` (1–64 chars); debe coincidir con `id` o `deviceCode` del token | `"ESP32-LAB-01"` | Usar el token de `ESP32-QA-01` en la URL de `ESP32-LAB-02` (`403`). |
| `clientEventId` | `string` (1–64 chars), único por dispositivo | `"ESP32-LAB-01-4f8a9c12-000001"` | Reutilizar `"1"` tras reiniciar el ESP32 sin `deviceEpoch` (se ignora por duplicado). |
| `cardUid` | 8 a 32 hex mayúsculas, **longitud par** | `"04A1B2C3D4E5F6"` | Longitud impar (`"4A1B2C3"`) o menos de 4 bytes (`< 8` chars). |
| `areaId` | **UUID v4** obligatorio (`z.uuid()`) | `"b56485d7-1826-435a-b242-701750f87da5"` | Enviar el código corto `"LAB_ELECTRONICS"` en lugar del UUID. |
| `occurredAt` | ISO 8601 con sufijo `Z` u offset (`z.iso.datetime({ offset: true })`) | `"2026-12-02T06:30:15.120Z"` | Omitir la `Z` final (`"2026-12-02T06:30:15"` falla validación). |
| `deviceEpoch` | **UUID válido** opcional (`z.uuid().optional()`) | `"4f8a9c12-7c2b-4d91-9a10-001122334455"` | Enviar un texto libre como `"boot-1"` (no es UUID -> error `400`). |
| `deviceSequence` | **String numérico** de 1 a 19 dígitos (`/^\d{1,19}$/`) | `"42"` | Enviarlo como número JSON sin comillas (`42` en vez de `"42"` -> error `400`). |
| `events` (Array) | Mínimo `1`, máximo `500` eventos; payload HTTP total `<= 1 MB` | Lotes de `25` a `50` eventos | Enviar `events: []` vacío (`400`) o miles de eventos juntos (`413`). |

### 5.2 Matriz obligatoria de coherencia `(decision, reasonCode)`

La función `isDecisionReasonCoherent` del servidor evalúa cada evento individualmente:

- Si `decision == "granted"`, el **único** `reasonCode` permitido es `"allowed"`, y la tarjeta **debe existir** en la base de datos (de lo contrario se rechaza con `card_unknown`).
- Si `decision == "denied"`, `reasonCode` **jamás** puede ser `"allowed"`.

El firmware debe ejecutar el siguiente orden exacto de evaluación al leer un UID:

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

La consola administrativa (`apps/admin/src/lib/assistant/metadataInterpreter.ts` y `AreasFloorPlan.tsx`) interpreta automáticamente las siguientes propiedades dentro de `metadata`:

- `"direction"`: `"entry"` o `"exit"` — **indispensable** para que el **Croquis de Áreas** mueva al empleado dentro o fuera del área protegida en tiempo real.
- `"reader"`: `"RC522"` — muestra el tipo de lector RFID 13.56 MHz en el asistente técnico.
- `"rssi"`: entero en `dBm` (`WiFi.RSSI()`, ej. `-58`) — clasifica la señal como *Excelente*, *Buena*, *Regular* o *Débil*.
- `"offline"`: `true` / `false` — resalta en la bitácora si el evento fue validado sin conexión a Internet.
- `"firmwareVersion"`: ej. `"1.0.0"` — trazabilidad de versión de firmware por evento.
- `"configVersion"`: string con la `syncVersion` local vigente al momento del acceso.
- `"simulated"`: `false` — distingue lecturas de hardware físico frente al simulador web.
- `"latencyMs"`: milisegundos empleados en leer y evaluar localmente la tarjeta.
- `"temperature"`: temperatura interna del SoC ESP32-S3 en `°C` (`temperatureRead()`).
- `"protocol"`: `"ISO14443A"`.

---

## 6. Entorno de Desarrollo y Código Completo del Dispositivo (ESP32-S3)

Puedes compilar y cargar el código usando **PlatformIO en VS Code** (recomendado para proyectos reproducibles) o **Arduino IDE 2.x**.

### 6.1 Configuración del entorno de compilación

#### Opción A: PlatformIO (`platformio.ini`) — Recomendado

Crea una carpeta independiente para el firmware (por ejemplo `scaccess-firmware/`, fuera del monorepo web o en tu entorno embebido) con la estructura:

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
[env:esp32-s3-devkitc-1]
platform = espressif32 @ ^6.9.0
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200
board_build.filesystem = littlefs

; Habilita salida Serial por el puerto USB nativo o UART segun el conector usado
build_flags =
  -DARDUINO_USB_MODE=1
  -DARDUINO_USB_CDC_ON_BOOT=1
  -DCORE_DEBUG_LEVEL=1

lib_deps =
  miguelbalboa/MFRC522 @ ^1.4.11
  bblanchon/ArduinoJson @ ^7.2.1
```

> **Nota para placas N16R8 (16 MB Flash + 8 MB Octal PSRAM):** agrega en `platformio.ini`:
> `board_build.arduino.memory_type = qio_opi` y `board_upload.flash_size = 16MB`.

#### Opción B: Arduino IDE 2.x

1. En **Archivo -> Preferencias -> URLs adicionales de gestor de tarjetas**, agrega:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. En **Herramientas -> Placa -> Gestor de tarjetas**, instala **esp32 by Espressif Systems** (`v3.0.x` o `v2.0.17`).
3. Selecciona la placa **ESP32S3 Dev Module** y ajusta:
   - **USB CDC On Boot:** `Enabled` (si conectas el cable al puerto marcado `USB`) o `Disabled` (si conectas al puerto marcado `UART` / `COM`).
   - **Partition Scheme:** `Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)` o `8M with spiffs` (compatible con LittleFS).
4. En **Gestor de bibliotecas**, instala:
   - **MFRC522** por *GithubCommunity / Miguel Balboa* (`>= 1.4.11`).
   - **ArduinoJson** por *Benoit Blanchon* (`>= 7.2.1` — **importante usar v7, no v6**).

---

### 6.2 Etapa 1 — Sketch de Diagnóstico Eléctrico y Escáner de UID

Carga este sketch **primero** para comprobar soldaduras, bus SPI, LEDs, buzzer, relé y obtener los UIDs hexadecimales exactos de tus tarjetas físicas antes de registrarlos en la consola web.

```cpp
#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>

// Pines seguros ESP32-S3 definidos en la Seccion 3.2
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
  delay(1500);
  Serial.println("\n=== DIAGNOSTICO DE HARDWARE ACCESA (ESP32-S3 + RC522) ===");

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

  // Inicializacion del bus FSPI en pines dedicados
  Serial.println("[2/3] Inicializando bus SPI y lector MFRC522...");
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  delay(50);

  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  Serial.printf("[3/3] Registro VersionReg MFRC522: 0x%02X\n", version);

  if (version == 0x00 || version == 0xFF) {
    Serial.println("[ERROR CRITICO] No hay comunicacion SPI con el RC522 (0x00/0xFF).");
    Serial.println(" -> Revisa soldaduras, 3.3V exactos, GND comun y cruce MOSI(11)/MISO(13).");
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

Una vez superado el diagnóstico eléctrico y registrados los UIDs en la consola web, carga el firmware definitivo de doble núcleo.

#### Archivo `include/config.h`

```cpp
#pragma once
#include <Arduino.h>

// ============================================================================
// 1. RED WI-FI (DEBE SER BANDA 2.4 GHz, WPA2-PSK; NO SOPORTA 5 GHz)
// ============================================================================
constexpr const char* WIFI_SSID     = "TU_RED_WIFI_24GHZ";
constexpr const char* WIFI_PASSWORD = "TU_PASSWORD_WIFI";

// ============================================================================
// 2. ENDPOINT DE LA API Y CREDENCIAL DEL DISPOSITIVO
// ============================================================================
// Para desarrollo en LAN usa HTTP con la IP de tu PC (NUNCA localhost):
//   "http://192.168.1.50:3000/api/v1"
// Para produccion/QA en Render usa HTTPS (sin barra diagonal al final):
//   "https://scaccess-api.onrender.com/api/v1"
constexpr const char* API_BASE_URL  = "https://scaccess-api.onrender.com/api/v1";

// En desarrollo o prototipo HTTPS sin fijar CA manual, puedes dejar TLS_INSECURE = true.
// En produccion estricta, cambia a false y pega el Root CA (ISRG Root X1 / GTS Root R1).
constexpr bool TLS_INSECURE         = true;
constexpr const char* ROOT_CA_PEM   = "";

// Identificador exacto registrado en POST /api/v1/access-devices
constexpr const char* DEVICE_CODE   = "ESP32-LAB-01";

// Token completo (<tokenId>.<secret>) devuelto UNA SOLA VEZ al emitir credencial
constexpr const char* DEVICE_TOKEN  = "devtok_REEMPLAZAR_ID.REEMPLAZAR_SECRETO_64_HEX";

// UUID v4 del area fisica donde esta instalada esta puerta/lector
constexpr const char* PRIMARY_AREA_ID = "b56485d7-1826-435a-b242-701750f87da5";

// Version reportada en metadata.firmwareVersion
constexpr const char* FIRMWARE_VERSION = "1.0.0";

// ============================================================================
// 3. ZONA HORARIA Y SERVIDORES NTP
// ============================================================================
// Cadena POSIX TZ para America/Tijuana (PST8PDT con cambio de horario automatico)
constexpr const char* POSIX_TIMEZONE = "PST8PDT,M3.2.0,M11.1.0";
constexpr const char* NTP_SERVER_1   = "pool.ntp.org";
constexpr const char* NTP_SERVER_2   = "time.nist.gov";

// ============================================================================
// 4. PINOUT FISICO EN ESP32-S3 (VER TABLA 3.2)
// ============================================================================
constexpr uint8_t PIN_RFID_SS        = 10;
constexpr uint8_t PIN_RFID_RST       = 9;
constexpr uint8_t PIN_SPI_SCK        = 12;
constexpr uint8_t PIN_SPI_MOSI       = 11;
constexpr uint8_t PIN_SPI_MISO       = 13;

constexpr uint8_t PIN_RELAY          = 14;
constexpr bool    RELAY_ACTIVE_HIGH  = true;   // false si tu modulo de rele activa en LOW

constexpr uint8_t PIN_LED_GREEN      = 15;
constexpr uint8_t PIN_LED_RED        = 16;
constexpr uint8_t PIN_LED_BLUE       = 17;
constexpr uint8_t PIN_BUZZER         = 21;
constexpr uint8_t PIN_DIRECTION_BTN  = 4;      // HIGH = "entry", LOW = "exit"

// ============================================================================
// 5. TEMPORIZACION Y LIMITES OPERATIVOS
// ============================================================================
constexpr uint32_t DOOR_UNLOCK_MS          = 3000;   // Tiempo de apertura del rele (3 s)
constexpr uint32_t CARD_COOLDOWN_MS        = 2500;   // Antirrebote para la misma tarjeta
constexpr uint32_t SYNC_INTERVAL_MS        = 45000;  // Descarga GET /sync cada 45 s
constexpr uint32_t EVENT_FLUSH_INTERVAL_MS = 10000;  // Revision de cola cada 10 s
constexpr uint32_t HTTP_TIMEOUT_MS         = 35000;  // Soporta cold start de Render (~30 s)
constexpr size_t   MAX_EVENTS_PER_BATCH    = 30;     // <= 500 por contrato; 30 cuida la RAM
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
  int16_t startMinutes;  // Minutos desde 00:00 (ej. 06:00 -> 360), -1 si no aplica
  int16_t endMinutes;    // Minutos desde 00:00 (ej. 22:00 -> 1320), -1 si no aplica
};

struct EvaluationResult {
  const char* decision;   // "granted" | "denied"
  const char* reasonCode; // Enum exacto de AccessReason (@scaccess/shared)
};

// ============================================================================
// OBJETOS GLOBALES Y PRIMITIVAS DE SINCRONIZACION ENTRE NUCLEOS
// ============================================================================
MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);
Preferences prefs;

SemaphoreHandle_t cacheMutex = nullptr;
SemaphoreHandle_t fsMutex    = nullptr;

std::vector<CachedArea>       gAreas;
std::vector<CachedEmployee>   gEmployees;
std::vector<CachedCredential> gCredentials;
std::vector<CachedPermission> gPermissions;
String gSyncVersion = "0";
String gDeviceEpoch = "";
bool   gClockSynced = false;
volatile size_t gPendingEventsCount = 0;

// Estado no bloqueante de actuadores en Core 1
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
// UTILIDADES DE HARDWARE, TIEMPO Y UUID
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

// Genera un UUID v4 RFC 4122 estricto compatible con z.uuid() del backend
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

// Convierte fecha civil UTC a dias desde 1970-01-01 sin depender de TZ local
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

// Devuelve timestamp ISO 8601 UTC con sufijo Z obligatorio para Zod
String getUtcIsoTimestamp() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  time_t nowSec = tv.tv_sec;
  uint32_t ms   = static_cast<uint32_t>(tv.tv_usec / 1000);

  // Si el ESP32 arranco sin Wi-Fi ni RTC antes de NTP, usa el ultimo epoch conocido + millis()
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
// CARGA DE CONFIGURACION LOCAL DESDE LITTLEFS A RAM
// ============================================================================
bool loadConfigFromLittleFS() {
  if (xSemaphoreTake(fsMutex, pdMS_TO_TICKS(5000)) != pdTRUE) return false;

  if (!LittleFS.exists(PATH_CONFIG)) {
    xSemaphoreGive(fsMutex);
    Serial.println("[CACHE] No existe /config.json aun. Esperando primera sincronizacion.");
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
    Serial.printf("[CACHE] Error parseando /config.json: %s\n", err.c_str());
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
          // Acepta 0=Domingo..6=Sabado o 7=Domingo (ISO)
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

  Serial.printf("[CACHE] Cargada syncVersion=%s | areas=%u | empleados=%u | tarjetas=%u | permisos=%u\n",
                newSyncVersion.c_str(),
                static_cast<unsigned>(gAreas.size()),
                static_cast<unsigned>(gEmployees.size()),
                static_cast<unsigned>(gCredentials.size()),
                static_cast<unsigned>(gPermissions.size()));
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

  // 1. Verificar que el area primaria este activa y asignada al dispositivo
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

  // 2. Buscar la credencial RFID por UID normalizado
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

  // 3. Verificar estado de la tarjeta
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

  // 4. Verificar estado del empleado titular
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

  // 5. Evaluar permisos para (employeeId, PRIMARY_AREA_ID)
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

    // Permiso vigente encontrado -> conceder acceso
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
    Serial.println("[QUEUE] No se pudo adquirir mutex de LittleFS para guardar evento.");
    return;
  }

  // Incrementar secuencia monotona persistente en NVS (serializada como string decimal)
  const uint64_t nextSeq = prefs.getULong64("seq", 0ULL) + 1ULL;
  prefs.putULong64("seq", nextSeq);

  char seqStr[24];
  snprintf(seqStr, sizeof(seqStr), "%llu", static_cast<unsigned long long>(nextSeq));

  // clientEventId <= 64 caracteres: <deviceCode>-<8hexEpoch>-<seq>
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
  meta["offline"]         = !isOnline;
  meta["firmwareVersion"] = FIRMWARE_VERSION;
  meta["configVersion"]   = gSyncVersion;
  meta["simulated"]       = false;
  meta["latencyMs"]       = latencyMs;
  meta["clockSynced"]     = gClockSynced;
  if (isOnline) {
    meta["rssi"] = WiFi.RSSI();
  }
  meta["temperature"] = serialized(String(temperatureRead(), 1));

  File qFile = LittleFS.open(PATH_QUEUE, "a");
  if (qFile) {
    serializeJson(ev, qFile);
    qFile.println();
    qFile.close();
    gPendingEventsCount = countQueuedEventsUnlocked();
  } else {
    Serial.println("[QUEUE] Error abriendo /events_queue.jsonl para escritura.");
  }

  xSemaphoreGive(fsMutex);

  Serial.printf("[EVENT] %s | %s (%s) | uid=%s | dir=%s | seq=%s | cola=%u\n",
                clientEventId, result.decision, result.reasonCode,
                cardUid.c_str(), direction, seqStr,
                static_cast<unsigned>(gPendingEventsCount));
}

// ============================================================================
// CLIENTE HTTP/HTTPS REUTILIZABLE (SOPORTA LAN HTTP Y RENDER HTTPS)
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

bool checkApiHealth() {
  WiFiClient plain;
  WiFiClientSecure secure;
  HTTPClient http;
  const String url = String(API_BASE_URL) + "/health";
  if (!beginHttpRequest(http, plain, secure, url)) return false;
  const int code = http.GET();
  http.end();
  return (code == 200);
}

// Descarga GET /api/v1/devices/{deviceCode}/sync con soporte ETag / 304
void syncConfigurationFromApi() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!checkApiHealth()) {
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
    Serial.printf("[SYNC] 304 Not Modified (configVersion=%s al dia).\n", knownEtag.c_str());
    http.end();
    return;
  }

  if (status != 200) {
    Serial.printf("[SYNC] Error HTTP %d en GET /sync: %s\n", status, http.getString().c_str());
    http.end();
    return;
  }

  const String payload = http.getString();
  String etag = http.header("ETag");
  etag.replace("\"", "");
  etag.trim();
  http.end();

  // Validar que el JSON sea integro antes de reemplazar el archivo activo
  JsonDocument testDoc;
  if (deserializeJson(testDoc, payload) != DeserializationError::Ok) {
    Serial.println("[SYNC] JSON recibido corrupto o incompleto; se conserva cache previa.");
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
    Serial.printf("[SYNC] 200 OK -> Configuracion actualizada atomicamente a version %s.\n",
                  versionToSave.c_str());
  }
}

// Sube lotes de hasta MAX_EVENTS_PER_BATCH a POST /api/v1/devices/{deviceCode}/events/sync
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
  if (!checkApiHealth()) return;

  // Construir cuerpo JSON: { "deviceId": "...", "events": [ ... ] }
  String requestBody = String("{\"deviceId\":\"") + DEVICE_CODE + "\",\"events\":[";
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
    Serial.printf("[EVENTS] Fallo subida HTTP %d (se reintentara sin perder eventos): %s\n",
                  status, responseBody.c_str());
    return;
  }

  JsonDocument respDoc;
  if (deserializeJson(respDoc, responseBody) != DeserializationError::Ok) {
    Serial.println("[EVENTS] Respuesta 200 invalida; se reintentara en el proximo ciclo.");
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
    const char* id = rej["clientEventId"] | "";
    const char* rc = rej["reasonCode"] | "unknown";
    const char* msg = rej["message"] | "";
    if (strlen(id) > 0) {
      rejectedIds.emplace_back(id);
      Serial.printf("[EVENTS][RECHAZADO] %s -> %s (%s)\n", id, rc, msg);
    }
  }

  // Reescribir la cola preservando cualquier evento nuevo escrito por Core 1 durante el POST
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

  Serial.printf("[EVENTS] Lote procesado -> aceptados/dup=%u | rechazados=%u | restantes=%u\n",
                static_cast<unsigned>(doneIds.size()),
                static_cast<unsigned>(rejectedIds.size()),
                static_cast<unsigned>(gPendingEventsCount));
}

// ============================================================================
// TAREA DE RED Y SINCRONIZACION EN CORE 0 (NO BLOQUEA LECTURAS RFID EN CORE 1)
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

    // 1. Mantener conexion Wi-Fi sin bloquear
    if (WiFi.status() != WL_CONNECTED) {
      if (nowMs - lastWifiTry >= 15000) {
        lastWifiTry = nowMs;
        Serial.println("[WIFI] Sin conexion; reintentando en segundo plano (modo offline activo)...");
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      }
      digitalWrite(PIN_LED_BLUE, gPendingEventsCount > 0 ? HIGH : LOW);
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }

    // 2. Sincronizar NTP cuando haya Wi-Fi
    if (!gClockSynced) {
      configTzTime(POSIX_TIMEZONE, NTP_SERVER_1, NTP_SERVER_2);
      struct tm tmCheck;
      if (getLocalTime(&tmCheck, 3000)) {
        gClockSynced = true;
        const time_t epochNow = time(nullptr);
        prefs.putULong64("lastEpoch", static_cast<uint64_t>(epochNow));
        Serial.printf("[NTP] Reloj sincronizado correctamente (epoch=%lld).\n",
                      static_cast<long long>(epochNow));
      }
    } else {
      const time_t epochNow = time(nullptr);
      if (epochNow > 1700000000) {
        prefs.putULong64("lastEpoch", static_cast<uint64_t>(epochNow));
      }
    }

    // 3. Descargar configuracion al conectar por primera vez o cada SYNC_INTERVAL_MS
    if (!firstSyncDone || (nowMs - lastSyncMs >= SYNC_INTERVAL_MS)) {
      digitalWrite(PIN_LED_BLUE, HIGH);
      syncConfigurationFromApi();
      lastSyncMs = millis();
      firstSyncDone = true;
    }

    // 4. Vaciar cola de eventos pendientes
    if (gPendingEventsCount > 0 && (nowMs - lastFlushMs >= EVENT_FLUSH_INTERVAL_MS)) {
      digitalWrite(PIN_LED_BLUE, HIGH);
      flushOfflineEventsToApi();
      lastFlushMs = millis();
    }

    // LED azul fijo si quedan eventos por subir; apagado si todo esta al dia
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
  Serial.println("\n=== CONTROLADOR OFFLINE-FIRST ACCESA (ESP32-S3) ===");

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

  // Inicializar NVS y asegurar un deviceEpoch UUID v4 persistente
  prefs.begin("scaccess", false);
  gDeviceEpoch = prefs.getString("epoch", "");
  if (gDeviceEpoch.length() != 36) {
    gDeviceEpoch = generateUuidV4();
    prefs.putString("epoch", gDeviceEpoch);
  }
  Serial.printf("[BOOT] Dispositivo: %s | deviceEpoch: %s\n", DEVICE_CODE, gDeviceEpoch.c_str());

  // Montar LittleFS (formatea automaticamente en el primer uso)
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

  // Inicializar bus SPI y lector RC522
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  gLastRfidReinitMs = millis();

  // Lanzar sincronizacion asincrona en Core 0 (stack 12 KB para TLS + JSON)
  xTaskCreatePinnedToCore(
    networkSyncTask,
    "NetworkSyncTask",
    12288,
    nullptr,
    1,
    nullptr,
    0
  );
}

void loop() {
  const uint32_t nowMs = millis();

  // 1. Cerrar rele automaticamente al cumplirse DOOR_UNLOCK_MS sin usar delay()
  if (gDoorUnlocked && (nowMs - gDoorUnlockStartMs >= DOOR_UNLOCK_MS)) {
    setRelayState(false);
  }

  // 2. Apagar LEDs de decision tras su ventana visual
  if (gLedOffAtMs > 0 && nowMs >= gLedOffAtMs) {
    digitalWrite(PIN_LED_GREEN, LOW);
    digitalWrite(PIN_LED_RED, LOW);
    gLedOffAtMs = 0;
  }

  // 3. Watchdog preventivo del RC522 ante descargas electrostaticas o ruido inductivo
  if (nowMs - gLastRfidReinitMs >= RFID_WATCHDOG_MS) {
    gLastRfidReinitMs = nowMs;
    rfid.PCD_Init();
  }

  // 4. Lectura no bloqueante de tarjetas RFID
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

  // Antirrebote para evitar encolar 5 eventos si dejan la tarjeta pegada al lector
  if (cardUid == gLastCardUid && (nowMs - gLastCardReadMs < CARD_COOLDOWN_MS)) {
    return;
  }
  gLastCardUid    = cardUid;
  gLastCardReadMs = nowMs;

  // Evaluar acceso contra cache local en RAM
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

  // Persistir evento en LittleFS para sincronizacion inmediata o diferida
  enqueueAccessEvent(cardUid, eval, direction, latencyMs);
}
```

---

## 7. Protocolo de Pruebas Paso a Paso (End-to-End y Offline)

Ejecuta estas 6 pruebas en orden para certificar el sistema completo antes de una evaluación académica o despliegue en campo:

| # | Prueba | Acción a Realizar | Resultado Esperado en Hardware y Sistema |
| :---: | :--- | :--- | :--- |
| **1** | **Arranque y Primera Sincronización** | Energiza el ESP32-S3 con Wi-Fi activo y abre el Monitor Serie a `115200` baudios. | Imprime `[NTP] Reloj sincronizado`, `[SYNC] 200 OK -> Configuracion actualizada` y en la siguiente ronda `[SYNC] 304 Not Modified`. En la consola web, el controlador pasa a estado **En línea** y sincronizado. |
| **2** | **Acceso Concedido (`entry` y `exit`)** | Presenta una tarjeta activa con permiso vigente (primero con el botón `GPIO4` suelto = `entry`, luego presionado = `exit`). | Relé abre `3 s`, LED verde enciende, `1 beep`. En menos de `10 s`, el evento aparece en **Bitácora de accesos**, el **Croquis de Áreas** muestra al empleado dentro/fuera y la **App Móvil** refleja el acceso. |
| **3** | **Tarjeta No Registrada (`card_unknown`)** | Acerca un llavero o tarjeta MIFARE virgen no dada de alta en el sistema. | Relé permanece cerrado, LED rojo, `3 beeps`. Se sincroniza como `denied` / `card_unknown` con `employeeId: null` conservado en el historial auditable. |
| **4** | **Operación Offline-First Real** | **Apaga el hotspot Wi-Fi** (o desconecta el router). Presenta 1 tarjeta válida y 1 tarjeta desconocida. Luego **vuelve a encender el Wi-Fi**. | Sin Internet, la puerta abre en `< 35 ms` para la tarjeta válida y el **LED Azul queda encendido fijo** indicando cola pendiente (`cola=2`). Al volver el Wi-Fi, sube el lote con `metadata.offline: true` y verás `occurredAt` varios minutos anterior a `receivedAt`. |
| **5** | **Bloqueo / Revocación Remota** | En la consola web, cambia la tarjeta a estado `blocked` (o revoca el permiso del empleado) y espera `<= 45 s` (un ciclo de `/sync`). | El servidor incrementa `configVersion`, el ESP32-S3 recibe `200 OK` en lugar de `304`, actualiza `/config.json` y al presentar la misma tarjeta ahora **deniega** con `card_blocked` (o `permission_missing`). |
| **6** | **Persistencia ante Corte Eléctrico** | Con el Wi-Fi apagado, genera 2 eventos (LED Azul fijo). Desconecta la energía del ESP32-S3 por completo, reconéctala y activa el Wi-Fi. | Al arrancar lee `/config.json` y `Eventos pendientes en cola local: 2` desde Flash `LittleFS` sin perder ningún registro, y los sincroniza al conectar. |

---

## 8. Catálogo Exhaustivo de Posibles Problemas y Soluciones (Troubleshooting)

### 8.1 Fallas Eléctricas, SPI y de Actuadores Físicos

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| Monitor Serie muestra `VersionReg: 0x00` o `0xFF` | 1. Tira de pines del RC522 sin soldar.<br>2. Cables `MOSI` (`GPIO11`) y `MISO` (`GPIO13`) invertidos.<br>3. RC522 dañado por haberse conectado antes a `5V`. | 1. Suelda todos los pines del módulo RC522.<br>2. Verifica continuidad pin a pin según la Tabla 3.2.<br>3. Mide `3.30 V` entre `3.3V` y `GND` del RC522; si ya recibió `5V`, reemplaza el módulo RC522. |
| El ESP32-S3 se reinicia o congela justo cuando la cerradura abre o cierra | Pico inductivo de voltaje inverso (*back-EMF*) de la bobina de 12 V o caída de tensión (*brownout*) por compartir fuente débil. | 1. Instala el diodo **`1N4007`** directamente en las terminales de la cerradura (franja plateada hacia `+12 V`).<br>2. Nunca alimentes el relé ni la cerradura desde el puerto USB de la laptop; usa la fuente externa de 12 V ≥ 2 A + Buck a 5 V.<br>3. Agrega `100 µF` + `100 nF` junto al RC522. |
| El lector deja de detectar tarjetas después de varias aperturas de puerta | Interferencia electromagnética (EMI) del solenoide desconfigura los registros internos del MFRC522. | Separa físicamente los cables de 12 V de los cables SPI del RC522 (mínimo 10 cm, nunca trenzados juntos). El firmware ya incluye `RFID_WATCHDOG_MS` que ejecuta `rfid.PCD_Init()` periódico para autorrecuperación. |
| Acercas una tarjeta RFID y **ni siquiera el sketch de diagnóstico la detecta** | La tarjeta es de **125 kHz (`EM4100` / `TK4100`)** o HID propietario en lugar de **13.56 MHz ISO14443A**. | El lector RC522 **solo lee 13.56 MHz** (MIFARE Classic 1K, Ultralight, NTAG213/215). Verifica con NFC Tools en un teléfono Android: si el celular la detecta como `ISO 14443-3A`, es compatible. |
| La cerradura permanece abierta todo el tiempo y se cierra al pasar tarjeta | Módulo de relé con lógica invertida (*Active LOW*) o cableado en el borne `NC` en lugar de `NO`. | Si el LED del relé enciende en reposo, cambia `RELAY_ACTIVE_HIGH = false` en `config.h`. Si es cerradura solenoide (*Fail-Secure*), usa `COM` + `NO`; si es electroimán (*Fail-Safe*), usa `COM` + `NC`. |
| Windows no detecta el puerto COM o PlatformIO falla en `Connecting...` | Cable USB solo de carga, conector `USB` vs `UART` equivocado en el DevKitC-1, o falta entrar en modo descarga. | 1. Usa un cable USB de datos comprobado en el puerto **`UART`** (o **`USB`** con `ARDUINO_USB_CDC_ON_BOOT=1`).<br>2. Para forzar carga manual: mantén presionado **`BOOT`**, presiona y suelta **`RST`**, y luego suelta **`BOOT`**. |
| Error `Guru Meditation Error: Cache disabled...` al iniciar | Se usó algún pin entre `GPIO26` y `GPIO37` en un módulo ESP32-S3 con Octal PSRAM (`N16R8`). | Respeta estrictamente los GPIOs de la Tabla 3.2 (`4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21`). |

---

### 8.2 Problemas de Conectividad Wi-Fi, Red Universitaria, NTP y HTTPS

| Síntoma Observado | Causa Raíz Más Probable | Solución Exacta Paso a Paso |
| :--- | :--- | :--- |
| `[WIFI] Sin conexion` permanente aunque el nombre y clave sean correctos | 1. El punto de acceso opera solo en **5 GHz**.<br>2. Red institucional (`eduroam` / WPA2-Enterprise) o con **Portal Cautivo**. | El radio del ESP32-S3 es **exclusivamente 2.4 GHz**. En campus universitarios (UTT), activa un *Hotspot* desde teléfono o router portátil configurado en **banda 2.4 GHz / Compatibilidad máxima**. |
| Conectado al Wi-Fi, pero `HTTP -1` (*Connection Refused* / *Timeout*) hacia API local | 1. Pusiste `localhost` o `127.0.0.1` en `API_BASE_URL`.<br>2. Firewall de Windows bloquea el puerto `3000`.<br>3. *AP Isolation* activo en el router. | 1. Reemplaza `localhost` por la IPv4 LAN de tu PC (`http://192.168.x.x:3000/api/v1`).<br>2. Crea la regla de entrada TCP `3000` en el Firewall de Windows (Sección 4.1).<br>3. Verifica que tu red en Windows esté marcada como **Red Privada** y no Pública. |
| Primera sincronización falla contra Render, pero funciona 30 segundos después | **Cold Start de Render Free:** el contenedor estaba suspendido tras 15 minutos sin peticiones. | Comportamiento normal del plan gratuito. El firmware mantiene `HTTP_TIMEOUT_MS = 35000` en Core 0 y conserva los eventos en `LittleFS`. Para demos en vivo, abre `/api/v1/health` en el navegador 2 minutos antes de presentar. |
| Error SSL/TLS (`-1` o fallo `mbedTLS`) contra `https://...onrender.com` | `TLS_INSECURE = false` con `ROOT_CA_PEM` vacío/vencido, o reloj del ESP32 en `1970` al validar la vigencia del certificado X.509. | En prototipo mantén `TLS_INSECURE = true`, o asegúrate de que `[NTP] Reloj sincronizado` ocurra **antes** de validar certificados con `ROOT_CA_PEM` (ISRG Root X1 / GTS Root R1). |
| Los eventos suben con fecha de `1970` o desfase horario en consola | El router bloquea tráfico saliente **UDP puerto 123 (NTP)** y el ESP32 nunca sincronizó hora. | Permite salida UDP `123` (o usa hotspot celular para el primer arranque, tras lo cual el firmware guarda `lastEpoch` en NVS). Para instalaciones aisladas permanentes, añade el módulo **RTC DS3231** en `GPIO8`/`GPIO18`. |

---

### 8.3 Errores HTTP y Rechazos de Contrato del Lado de la API

| Código / Respuesta de la API | Mensaje o Código Interno | Causa Exacta en el Backend (`apps/api`) | Cómo Corregirlo |
| :--- | :--- | :--- | :--- |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceSequence` | Se envió como número (`"deviceSequence": 1`) en lugar de string (`"1"`). | Serializar siempre `deviceSequence` entre comillas como cadena numérica de 1 a 19 dígitos. |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `deviceEpoch` | Se envió un string que no cumple formato UUID (`"boot-01"` o `""` vacío). | Generar un UUID v4 real (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`) o no incluir la propiedad. |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `occurredAt` | Fecha sin sufijo `Z` ni zona horaria (`"2026-12-01T12:00:00"`). | Formatear siempre en UTC terminado en `Z` (`"2026-12-01T12:00:00.000Z"`). |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `areaId` | Se envió el código textual del área (`"LAB_ELECTRONICS"`) o cadena vacía. | `PRIMARY_AREA_ID` debe ser el **UUID** del área (`"b56485d7-..."`), copiado de `GET /api/v1/areas`. |
| **`400 Bad Request`** | `VALIDATION_ERROR` en `cardUid` | UID con separadores mal formados, caracteres no hex o longitud impar. | Enviar solo `0-9A-F` en mayúsculas con longitud par entre 8 y 32 caracteres. |
| **`401 Unauthorized`** | `Device authentication required` / `Invalid device credentials` | Falta cabecera `Authorization: Bearer ...`, token mal copiado, credencial revocada o expirada en `device_credentials`. | Emite una nueva credencial en **Controladores ESP32-S3 -> Emitir credencial**, copia el string `<tokenId>.<secret>` completo sin espacios y actualiza `DEVICE_TOKEN`. |
| **`403 Forbidden`** | `Device token does not match requested device` | El `DEVICE_TOKEN` pertenece a otro controlador distinto al `DEVICE_CODE` de la URL. | Verifica que `DEVICE_CODE` coincida exactamente con el `deviceCode` del dispositivo al que le emitiste ese token. |
| **`403 Forbidden`** | `Device is not active` | El dispositivo tiene `status` en `maintenance` o `inactive` en PostgreSQL. | En la consola web (**Controladores ESP32-S3**), edita el dispositivo y cámbialo a estado **Activo (`active`)**. |
| **`413 Payload Too Large`** | `PAYLOAD_TOO_LARGE` | El cuerpo JSON superó el límite de `1 MB` configurado en `express.json({ limit: '1mb' })`. | Mantén `MAX_EVENTS_PER_BATCH` entre `25` y `50` eventos por petición `POST`. |
| **`200 OK` con `rejected[]`** | `invalid_decision_reason` | Se envió `granted` con motivo distinto de `allowed`, o `denied` con `allowed`. | Usa únicamente pares coherentes según la Matriz 5.2; el evento rechazado se mueve a `/events_rejected.jsonl` para no atascar la cola. |
| **`200 OK` con `rejected[]`** | `card_unknown` | El firmware envió `decision: "granted"` para una tarjeta que no existe en PostgreSQL. | Nunca conceder acceso por defecto (modo *fail-open* prohibido); una tarjeta desconocida siempre debe evaluarse como `denied` + `card_unknown`. |
| **`200 OK` con `rejected[]`** | `area_not_allowed` | El `areaId` del evento no existe en la tabla `areas`. | Corregir `PRIMARY_AREA_ID` en `config.h` con un UUID real de `GET /api/v1/areas`. |
| **`200 OK` en `/sync` vacío** | `areas: []`, `credentials: []`, `permissions: []` | 1. El controlador no tiene áreas asociadas (`areaIds: []`).<br>2. El área tiene `isActive: false`.<br>3. Los empleados están `inactive`/`suspended` o **aún no tienen permiso otorgado en esa área**. | Edita el controlador en la consola web para asignarle el área activa y otorga al menos un **Permiso de acceso** vigente en **Permisos de acceso**. |

---

### 8.4 Problemas de Visualización en Consola Web y App Móvil

| Síntoma Observado | Causa Raíz | Solución |
| :--- | :--- | :--- |
| El evento aparece en **Bitácora de accesos**, pero el **Croquis de Áreas** no muestra al empleado dentro | 1. El evento fue `denied` (solo accesos `granted` mueven presencia).<br>2. Falta `metadata.direction` (`"entry"` / `"exit"`).<br>3. El código del área no corresponde a las zonas del croquis (`MAIN_ENTRANCE`, `LAB_ELECTRONICS`, `SERVER_ROOM`, `ADMIN_OFFICES`, `WAREHOUSE_RFID`, `QA_TEST_AREA`). | Verifica que el firmware envíe `metadata.direction: "entry"` (o `"exit"` al salir) y que el área tenga uno de los códigos operativos del croquis. |
| El Dashboard sigue marcando el controlador como **`outOfSync`** aunque ya subió eventos | Subir eventos (`POST .../events/sync`) actualiza `lastEventReceivedAt`, pero **solo `GET .../sync`** iguala `device_sync_state.configVersion` con `access_devices.configVersion`. | Espera el siguiente ciclo de `syncConfigurationFromApi()` (`<= 45 s`) o reinicia el ESP32-S3 con Wi-Fi activo para forzar `GET .../sync` inmediato. |
| El empleado inicia sesión en la **App Móvil**, pero no ve las lecturas de su tarjeta | La cuenta de usuario (`user_accounts`) no tiene `employeeId` vinculado al mismo empleado dueño de la credencial RFID. | En **Usuarios** de la consola web (`admin`), vincula la cuenta con el empleado correspondiente o crea el empleado con aprovisionamiento automático activado. |

---

## 9. Lista Rápida de Verificación Pre-Demo / Pre-Producción

- [ ] Fuente de 12 V DC ≥ 2 A probada y regulador Buck calibrado exactamente a **5.00 V DC** antes de conectar el ESP32-S3.
- [ ] Pin `3.3V` del lector **RC522** conectado únicamente al pin **`3V3`** del ESP32-S3 (nunca a `5V`), con pines soldados y tierra común (`GND`) verificada.
- [ ] Diodo **`1N4007`** instalado en antiparalelo sobre la cerradura de 12 V (franja plateada hacia `+12 V`).
- [ ] Área activa, Empleado activo, Tarjeta RFID activa (UID normalizado de 8–32 hex pares) y Permiso vigente creados en ese orden en la consola web **Accesa**.
- [ ] Dispositivo registrado en estado **`active`**, con el área asignada en `areaIds` y token `<tokenId>.<secret>` copiado en `config.h`.
- [ ] Hotspot o red Wi-Fi operando en **2.4 GHz** y endpoint `/api/v1/health` despierto antes de iniciar la demostración.
- [ ] Prueba de desconexión Wi-Fi superada: apertura local en `< 35 ms`, encendido del LED Azul de cola pendiente y vaciado automático al reconectar sin duplicar eventos.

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
