<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/Attestia/readme.png" alt="Attestia" width="400">
</p>

<p align="center">
  <a href="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml"><img src="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/mcp-tool-shop-org/Attestia"><img src="https://codecov.io/gh/mcp-tool-shop-org/Attestia/graph/badge.svg" alt="codecov"></a>
  <a href="https://mcp-tool-shop-org.github.io/attestia/"><img src="https://img.shields.io/badge/Landing_Page-live-blue" alt="Landing Page"></a>
  <a href="https://opensource.org/license/mit/"><img src="https://img.shields.io/badge/License-MIT-yellow" alt="MIT License"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/attestia"><img src="https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/attestia/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17810"><img src="https://www.bestpractices.dev/projects/17810/badge" alt="OpenSSF Best Practices"></a>
</p>

<p align="center"><strong>Prueba de que un evento, una transacción o una transición de estado tuvo lugar, vinculada a una cadena.</strong></p>

---

## Misión

Creemos que el dinero, dondequiera que se encuentre y cómo se mueva, merece el mismo rigor que los sistemas que lo crearon. Los contratos inteligentes se ejecutan. Las cadenas de bloques registran. Pero nadie *da fe*.

Attestia proporciona esa capa para el dinero: gobernanza estructural, contabilidad determinista e intención aprobada por humanos, en diferentes cadenas, organizaciones e individuos.

No movemos su dinero. Demostramos lo que sucedió, limitamos lo que puede suceder y hacemos que el registro financiero sea inquebrantable.

### Lo que defendemos

- **La verdad por encima de la velocidad.** Cada evento financiero es de solo agregado, reproducible y conciliable. Si no se puede probar, no sucedió.
- **Los humanos aprueban; las máquinas verifican.** La IA asesora, los contratos inteligentes se ejecutan, pero nada se mueve sin la autorización explícita de un humano. Nunca.
- **Gobernanza estructural, no gobernanza política.** No votamos sobre lo que es válido. Definimos invariantes que se cumplen incondicionalmente: la identidad es explícita, la línea de descendencia es ininterrumpida, el orden es determinista.
- **La intención no es la ejecución.** Declarar lo que se desea y hacerlo son actos separados con puertas de enlace separadas. La brecha entre ellos es donde reside la confianza.
- **Las cadenas son testigos, no autoridades.** XRPL da fe. Ethereum liquida. Pero la autoridad proviene de reglas estructurales, no del consenso de ninguna cadena.
- **La infraestructura aburrida es la que triunfa.** El mundo no necesita otro protocolo DeFi. Necesita la capa de contabilidad subyacente, la infraestructura financiera que hace que todo lo demás sea confiable.

## Lugar en el sistema

Attestia, Cognate y RepoMesh son tres productos.

**Attestia** demuestra que un evento, una transacción o una transición de estado tuvo lugar y vincula esa prueba a una cadena. El dominio que proporciona es la verdad financiera: bóveda personal, tesorería de la organización y registro. Sus primitivas de prueba son un almacén de eventos de solo agregado y pruebas de Merkle.

**Cognate** es el dominio de gobernanza de IA en esas primitivas: modelo de línea de descendencia, decisiones de política, capacidades del agente e integridad de las indicaciones y los resultados. No mantiene un segundo almacén de eventos.

**RepoMesh** es la red de lanzamiento: eventos firmados, manifiestos de nodos y un reloj de confianza anclado en XRPL. Mantiene su propio libro mayor RFC 6962. No utiliza el árbol de Merkle de Attestia.

Cognate llama a Attestia cuando necesita una prueba, y a RepoMesh cuando necesita que se verifique un lanzamiento.

---

## Arquitectura

Attestia es tres sistemas, una verdad:

```
┌─────────────────────────────────────────────────────────┐
│                      ATTESTIA                           │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │   Personal   │  │     Org      │  │              │  │
│  │    Vault     │  │   Treasury   │  │   Registrum  │  │
│  │              │  │              │  │              │  │
│  │  Observe.    │  │  Distribute. │  │  Govern.     │  │
│  │  Budget.     │  │  Account.    │  │  Attest.     │  │
│  │  Allocate.   │  │  Reconcile.  │  │  Constrain.  │  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  │
│         │                 │                 │           │
│         └────────────┬────┘                 │           │
│                      │                      │           │
│              ┌───────┴───────┐              │           │
│              │  Cross-System │◀─────────────┘           │
│              │ Reconciliation│                           │
│              └───────┬───────┘                           │
│                      │                                   │
│              ┌───────┴───────┐                           │
│              │ XRPL Witness  │                           │
│              │  (attestation)│                           │
│              └───────────────┘                           │
└─────────────────────────────────────────────────────────┘
```

| Sistema | Función | Origen |
|--------|------|--------|
| **Personal Vault** | Observación de cartera multi-cadena, presupuestación por envolvente, declaración de intención | Evolucionado a partir de NextLedger |
| **Org Treasury** | Nómina determinista, distribuciones de DAO, financiación de doble puerta de enlace, libro mayor de doble entrada | Evolucionado a partir de Payroll Engine |
| **Registrum** | Registrador estructural: 11 invariantes, validación de doble testigo, atestación de XRPL | Sin cambios: capa constitucional |

---

## Pruébalo en 2 minutos

La forma más rápida de comprender Attestia es observar cómo un pago fluye a través de todo el proceso. La demostración interactiva ejecuta la secuencia completa de **Intención → Aprobación → Ejecución → Verificación → Atestación → Prueba** de principio a fin; cada etapa se calcula en tiempo real con los paquetes de dominio reales (coincidencia, hash, atestación de estilo XRPL, prueba de Merkle), no una simulación.

```bash
pnpm install   # Install all dependencies
pnpm build     # Build all packages
pnpm demo      # Walk the full pipeline (~10s, paced for readability)
```

Verá cómo un único pago de nómina se convierte en una prueba criptográfica verificable de forma independiente, paso a paso. Agregue `--fast` para omitir el ritmo y ejecutarlo instantáneamente: `pnpm demo --fast` (`pnpm demo --help` enumera todas las marcas).

---

## Patrón central

Cada interacción sigue un flujo:

```
Intent → Approve → Execute → Verify
```

1. **Intención:** un usuario o sistema declara el resultado deseado.
2. **Aprobación:** Registrum valida estructuralmente; un humano firma explícitamente.
3. **Ejecución:** se envía la transacción en la cadena.
4. **Verificación:** la conciliación confirma; XRPL da fe del registro.

Ningún paso es opcional. Ningún paso se automatiza.

---

## Principios

| Principio | Implementación |
|-----------|---------------|
| Registros de solo agregado | No hay ACTUALIZAR, no hay ELIMINAR: solo nuevas entradas |
| Falla de forma segura | El desacuerdo detiene el sistema, nunca se corrige en silencio |
| Reproducción determinista | Los mismos eventos producen el mismo estado, siempre |
| Solo IA de asesoramiento | La IA puede analizar, advertir, sugerir, pero nunca aprobar, firmar o ejecutar |
| Observación multi-cadena | Ethereum, XRPL, Solana, L2s: capa de lectura independiente de la cadena |
| Identidad estructural | Explícita, inmutable, única: no biométrica, sino constitucional |

---

## Estado

Versión 2.1.7. 15 paquetes de espacio de trabajo, 2693 pruebas en CI más 3 pruebas de humo de paquetes (2696 en total), 91,0-100% de cobertura de declaraciones por paquete, todo en verde. Construyendo en público.

| Paquete | Pruebas | Propósito |
|---------|-------|---------|
| `@attestia/types` | 75 | Tipos de dominio compartidos (cero dependencias) |
| `@attestia/registrum` | 423 | Gobernanza constitucional: 11 invariantes, doble testigo |
| `@attestia/ledger` | 157 | Motor de doble entrada de solo agregado |
| `@attestia/chain-observer` | 306 | Observación de solo lectura multi-cadena (EVM + XRPL + Solana + L2s) |
| `@attestia/vault` | 93 | Bóveda personal: carteras, presupuestos, intenciones |
| `@attestia/treasury` | 109 | Tesorería de la organización: nómina, distribuciones, puertas de enlace de financiación |
| `@attestia/reconciler` | 104 | Coincidencia cruzada 3D + atestación de Registrum |
| `@attestia/witness` | 299 | Atestación en cadena de XRPL, gobernanza multi-firma de falla segura, reintento |
| `@attestia/verify` | 273 | Verificación de reproducción, evidencia de cumplimiento, aplicación de SLA |
| `@attestia/event-store` | 263 | Persistencia de eventos de solo agregado, JSONL, cadena de hash, 34 tipos de eventos |
| `@attestia/proof` | 99 | Árboles de Merkle (RFC 6962), pruebas de inclusión, empaquetado de pruebas de atestación |
| `@attestia/sdk` | 116 | SDK de cliente HTTP con tipado y firma de solicitudes Ed25519 (`attestia-request-v1`) |
| `@attestia/node` | 376 | API REST de Hono: persistencia duradera, solicitudes firmadas Ed25519, autenticación, multi-tenencia, OpenAPI |
| `@mcptoolshop/attestia` | 3 | El paquete npm publicado: todas las bibliotecas anteriores en un solo paquete, con exportaciones de subrutas (pruebas básicas, ejecutadas por `pnpm test`; la ejecución de cobertura de CI no las incluye) |
| `@attestia/demo` | — | Demostración interactiva de CLI: recorrido por todo el flujo de trabajo de Attestia (privado, sin pruebas) |

### Novedades en la versión 2.1

- **2.1.7: Solicitudes firmadas con Ed25519, firma múltiple con cierre por defecto en caso de fallo, composición TLS y gobernanza SPDX.** Se añadió la firma asimétrica de solicitudes `attestia-request-v1` Ed25519 en `@attestia/node` (`ED25519_KEYS`, `SIGNED_REQUESTS_MODE`, verificación del cuerpo canónico JCS, ventana de repetición, enlace de actor) y `@attestia/sdk`, se configuró `MultiSigWitness` para que falle de forma segura con `MultiSigRequiredError` en producción, a menos que se configure `governance`, se añadió una protección reforzada de `docker-compose.tls.yml` + `Caddyfile.tls`, se vinculó `site-config.ts` dinámicamente a `package.json` (`scripts/check-site-version.mjs`) y se añadieron encabezados SPDX por archivo, aplicados mediante CI (`scripts/check-spdx.mjs`, `MAINTAINERS.md` y `GOVERNANCE.md`).
- **2.1.6: OpenSSF Mejora del sistema de evaluación y ampliación de las pruebas de seguridad.** Se reforzaron todos los flujos de trabajo de GitHub Acciones (`permissions: {}`, acciones con hash SHA, `Dockerfile` con hash de resumen), se ampliaron las suites de pruebas de seguridad `fast-check` en `proof`, `vault`, `reconciler`, `node` y `ledger`, y se añadieron las insignias de OpenSSF Sistema de evaluación + Mejores prácticas (`#17810`).
- **2.1.2: recuperación ante fallos para el registro de eventos.** Si un proceso de escritura se interrumpe a mitad de una línea, `JsonlEventStore` omite la última línea incompleta al reabrir el archivo y, en la primera operación de escritura, añade un salto de línea para que los nuevos eventos comiencen en una línea nueva. El fragmento incompleto permanece en el archivo y se omite en cada carga. Los eventos cuyo `append()` se ha devuelto se guardan en el disco. Un evento dañado en medio del registro sigue impidiendo que se abra el almacén (`INTEGRITY_VIOLATION`, con el valor predeterminado `verifyOnLoad: true`). El archivo README del almacén de eventos indica [qué se conserva después de una reanudación](packages/event-store/README.md).
- **2.1.1: Zod 4.** La validación ahora se ejecuta con Zod 4.6.7. Se modificó la redacción de los mensajes de validación predeterminados en `details.issues[].message` y en `ConfigError` (por ejemplo, `"Required"` ahora es `"Invalid input: expected <type>, received undefined"`). Los códigos de error, las rutas de los problemas, el formato de error HTTP y los mensajes de refinamiento propios de Attestia no se modificaron, por lo que debe comparar por códigos y rutas, no por el texto del mensaje.
- **2.1.0: un registro de eventos duradero para el servicio.** `ATTESTIA_EVENTS_FILE` abre ese archivo como el registro de eventos del propietario configurado. Si no se establece, el servicio permanece en la memoria. Una entrada `API_KEYS` con formato incorrecto ya no provocará que la clave aparezca en el error de inicio.

Consulte [CHANGELOG.md](CHANGELOG.md) para obtener la lista completa.

### Desarrollo

```bash
pnpm install          # Install all dependencies
pnpm build            # Build all packages
pnpm test             # Run all tests (2,696)
pnpm test:coverage    # Run with coverage reporting
pnpm typecheck        # Type-check all packages
pnpm bench            # Run benchmarks
```

### Pruebas de integración de XRPL

Un nodo `rippled` independiente se ejecuta en Docker para realizar pruebas de integración deterministas en la cadena: no hay dependencia de una red de prueba, no hay grifo, cierre de libro mayor en menos de un segundo.

```bash
docker compose up -d              # Start standalone rippled
pnpm --filter @attestia/witness run test:integration  # Run on-chain round-trip tests
docker compose down               # Stop rippled
```

### Documentación

| Documento | Propósito |
|----------|---------|
| [HANDBOOK.md](HANDBOOK.md) | Descripción general y referencia completa del paquete |
| [ROADMAP.md](ROADMAP.md) | Hoja de ruta del proyecto por fases |
| [DESIGN.md](DESIGN.md) | Decisiones de arquitectura |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Gráfico del paquete, flujos de datos, modelo de seguridad |
| [REFERENCE_ARCHITECTURE.md](REFERENCE_ARCHITECTURE.md) | Pila de 5 capas, patrones de implementación, límites de confianza |
| [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md) | Integración de API con ejemplos de curl + uso del SDK |
| [VERIFICATION_GUIDE.md](VERIFICATION_GUIDE.md) | Guía de reproducción paso a paso para auditores |
| [THREAT_MODEL.md](THREAT_MODEL.md) | Análisis STRIDE por componente |
| [CONTROL_MATRIX.md](CONTROL_MATRIX.md) | Mapeos de amenaza → control → archivo → prueba |
| [SECURITY.md](SECURITY.md) | Política de divulgación responsable |
| [INSTITUTIONAL_READINESS.md](INSTITUTIONAL_READINESS.md) | Lista de verificación de preparación para la adopción |
| [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md) | Puntos de referencia registrados |

---

## Seguridad y alcance de los datos

- **Datos a los que se accede:** Lee y escribe entradas del libro mayor financiero, registros de atestación y pruebas criptográficas. El servicio escribe su registro de eventos en el archivo especificado por `ATTESTIA_EVENTS_FILE` cuando se establece. Se conecta a los nodos de la cadena de bloques (XRPL) cuando el módulo de testigo está activo.
- **Datos a los que NO se accede:** No hay telemetría. No hay almacenamiento de credenciales de usuario. No hay análisis de terceros.
- **Integridad en el disco:** el registro de eventos solo se puede agregar y está encadenado por hash. Se omite una última línea incompleta de un fallo y el registro se reanuda; cualquier daño que interrumpa la cadena impide que el almacén se abra de forma predeterminada.
- **Permisos requeridos:** Acceso de lectura/escritura a los directorios de datos locales. Acceso de red solo para la atestación de la cadena de bloques. Consulte [THREAT_MODEL.md](THREAT_MODEL.md) para obtener el análisis STRIDE completo.

## Scorecard

| Puerta de enlace | Estado |
|------|--------|
| A. Línea de base de seguridad | APROBADO |
| B. Manejo de errores | APROBADO |
| C. Documentación para operadores | APROBADO |
| D. Prácticas de envío | APROBADO |
| E. Identidad | APROBADO |

## Licencia

[MIT](LICENSE)

---

Creado por <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
