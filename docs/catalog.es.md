# Amiga IA — Catálogo Completo de Capacidades

[English](catalog.md) | [Español](catalog.es.md)

Especificación completa y matriz funcional de las **37 capacidades (12 subagentes autónomos y 25 skills declarativas)** incluidas en el ecosistema Amiga IA. Todas las capacidades se adhieren estrictamente al prefijo de espacio de nombres `ami-`.

Las capacidades se distribuyen en packs definidos en `registry/packs.json`: `essential` (obligatorio), `cleanroom` (sección 2), `discovery` (`ami-discover-ai-agents`, `ami-discover-automations`), `data` y `ui`. Consulta la [Guía de la CLI e Instalación](cli-installation-guide.es.md) para elegir packs.

---

## 1. Orquestadores Maestros y Revisión de Código

Subagentes autónomos y skills que coordinan flujos de trabajo multi-hilo, realizan inspecciones profundas de Pull Requests y efectúan auditorías de falsificación adversarial.

| Componente | Tipo | Responsabilidad y Capacidades |
|---|---|---|
| **`ami-tech-lead`** | Agente | Orquestador maestro de arquitectura y planificación. Evalúa la salud del repositorio, diseña planos arquitectónicos, desglosa requerimientos y hace cumplir contratos modulares. |
| **`ami-pr-reviewer`** | Agente | Orquestador de revisión de PRs que evalúa cambios mediante modos duales (Revisión Estática vs Revisión Dinámica con ejecución de tests), ingestión de contexto y trazabilidad adversarial. |
| **`ami-adversarial-verifier`** | Agente | Revisor de contexto limpio que evalúa únicamente el diff y los requerimientos, buscando defectos basados en evidencia para eliminar el sesgo de confirmación. |
| **`ami-change-validator`** | Agente | Validador de cambios y preparación de PR en solo lectura. Ejecuta verificaciones de calidad, dependencias y tests, y en modo `pr` evalúa tamaño, conflictos, desfase documental y borrador de PR. |
| **`ami-expert-council`** | Agente | Evalúa opciones arquitectónicas en competencia desde vectores ortogonales (simplicidad, escala y resiliencia, red team adversarial) en un solo pase estructurado, sin lanzar subagentes, y recomienda una indicando las condiciones que cambiarían la recomendación. |
| **`ami-ship-change`** | Skill | Orquestador en sesión principal con modos `commit-only`, `push` y `pr`. Planifica Conventional Commits estructurados y coordina validación y autorrevisión en paralelo, verificación adversarial, push remoto y creación de PR con confirmaciones numeradas. |
| **`ami-review-self-pr`** | Skill | Actúa como un Ingeniero Senior riguroso auditando código local en curso, aplicando sondeos de 5 dimensiones (`[Blind-Spot Probe]`) y ciclos de remediación autónoma. |
| **`ami-review-peer-pr`** | Skill | Realiza revisiones de código en PRs de compañeros con trazabilidad hacia criterios de aceptación y auditorías de falsificación (`[Falsification Check]`) para eliminar falsas alarmas. |
| **`ami-analyze-pr-comments`** | Skill | Analiza observaciones dejadas por revisores en PRs activos, estructurando planes de acción y formulando respuestas técnicas precisas. |
| **`ami-detect-pr-conflicts`** | Skill | Identifica commits superpuestos y posibles conflictos de merge entre ramas activas antes de crear o proponer Pull Requests. |

---

## 2. Pruebas y TDD Cleanroom (Doble Ciego)

Componentes que aplican el aislamiento estricto de Ingeniería de Software Cleanroom (Harlan Mills), erradicando el sesgo de confirmación y el sobreajuste de tests en LLMs.

| Componente | Tipo | Responsabilidad y Capacidades |
|---|---|---|
| **`ami-cleanroom-arbiter`** | Agente | Árbitro maestro de TDD Cleanroom. Congela contratos formales de interfaz (`docs/contracts/`), despacha agentes aislados de implementación y testing, ejecuta suites de prueba y adjudica fallos. |
| **`ami-cleanroom-builder`** | Agente | Implementador de código de producción para TDD Cleanroom. Escribe código estrictamente a partir de contratos formales sin acceso al código de los tests. |
| **`ami-cleanroom-tester`** | Agente | Diseñador de pruebas de caja negra para TDD Cleanroom. Genera tests de límites y casos negativos estrictamente a partir de contratos, aislado del código de producción. |
| **`ami-orchestrate-cleanroom`** | Skill | Flujo de orquestación de TDD Cleanroom. Clarifica especificaciones, congela contratos de interfaz formales, despacha agentes aislados y coordina ciclos de arbitraje. |
| **`ami-create-tests`** | Skill | Genera pruebas unitarias y de regresión enfocadas en código recién modificado que carece de cobertura automatizada. |

---

## 3. Arquitectura, Higiene de Código y Ciclo de Vida del Conocimiento

Herramientas para auditar deuda técnica, gestionar registros de decisiones arquitectónicas (ADRs), evaluar dependencias y mantener la memoria del repositorio.

| Componente | Tipo | Responsabilidad y Capacidades |
|---|---|---|
| **`ami-repo-auditor`** | Agente | Orquestador maestro que evalúa concurrentemente deuda técnica, higiene de dependencias y vulnerabilidades de seguridad en todos los módulos del repositorio. |
| **`ami-release-manager`** | Agente | Orquestador central que calcula etiquetas de versión semántica, redacta notas de lanzamiento en los idiomas que declara el repositorio y automatiza publicaciones en GitHub Releases. |
| **`ami-discover-ai-agents`** | Skill | Audita repositorios para descubrir skills y subagentes de dominio, generando configuraciones nativas para Antigravity, Claude Code y Codex. |
| **`ami-discover-automations`** | Skill | Escanea el repositorio en busca de pipelines de CI/CD, scripts de empaquetado y tareas de dominio, detectando oportunidades de automatización de alto ROI. |
| **`ami-audit-quality`** | Skill | Inspecciona código modificado evaluando mantenibilidad, buenas prácticas de diseño modular, seguridad, consistencia de esquemas de datos y solidez estructural. |
| **`ami-scan-tech-debt`** | Skill | Escanea el repositorio en busca de deuda técnica, importaciones obsoletas, duplicidad lógica, código muerto y comentarios pendientes (TODOs/FIXMEs). |
| **`ami-analyze-dependencies`** | Skill | Audita la salud de las librerías del proyecto, detectando dependencias no utilizadas, desactualizadas, vulnerables o fantasma en manifiestos de paquetes. |
| **`ami-manage-docs`** | Skill | Administrador integral de documentación y memoria. Diseña nueva documentación, sincroniza wikis con diffs de código, cosecha aprendizajes y poda notas obsoletas. |
| **`ami-research-context`** | Skill | Investiga documentación externa y puntos de referencia actualizados, persistiendo hallazgos en `docs/external-references/` para evitar degradación de contexto. |
| **`ami-prepare-release`** | Skill | Calcula etiquetas semánticas y redacta notas de lanzamiento a partir del historial git en un flujo atómico previo al etiquetado, en los idiomas que declara el repositorio (inglés si no declara ninguno). |
| **`ami-debug-issue`** | Skill | Aplica un proceso de depuración sistemático y basado en evidencia, aislando la causa raíz sin suposiciones y redactando tests de regresión. |
| **`ami-architect-project`** | Skill | Configura de forma interactiva la arquitectura inicial de proyectos, evaluando tecnologías, estructura de carpetas y documentación base bilingüe. |
| **`ami-plan-feature`** | Skill | Flujo interactivo de planificación de características. Clarifica ambigüedades y propone alternativas arquitectónicas antes de redactar planes de implementación. |
| **`ami-stress-test-idea`** | Skill | Conduce análisis adversarial *pre-mortem* sobre propuestas técnicas, exponiendo puntos únicos de fallo (SPOFs), condiciones de carrera y explosión de costes. |

---

## 4. Arquitectura de UX, Prototipado de UI y Auditoría de Consistencia

Agentes y habilidades especializadas para la creación ágil de prototipos visuales interactivos y auditoría de tokens de diseño.

| Componente | Tipo | Responsabilidad y Capacidades |
|---|---|---|
| **`ami-ui-builder`** | Agente | Especialista maestro en UI, UX y prototipado de interfaces. Construye maquetas interactivas en HTML5 y Tailwind CSS y especificaciones vivas sin saturar la ventana de contexto principal. |
| **`ami-prototype-ui`** | Skill | Genera maquetas autocontenidas e interactivas en HTML5 y Tailwind CSS (`docs/mockups/`) para la validación visual rápida de requerimientos. |
| **`ami-design-ux`** | Skill | Arquitecto maestro de UX. Diseña flujos de usuario, modelos mentales, ergonomía de interacción, heurísticas de usabilidad, matrices de 5 estados (ideal, vacío, carga, error, parcial) y microcopy accionable (`docs/ux/`). |
| **`ami-audit-ui-consistency`** | Skill | Audita código y recursos de UI en web, escritorio y móvil para verificar adherencia a tokens de diseño, jerarquía de botones, estados interactivos y ausencia de iconos duplicados. |
| **`ami-generate-icons`** | Skill | Diseña iconos SVG maestros (o adapta arte raster/existente) y exporta sets verificados multiplataforma (`.ico`, `.icns`, PNG, SVG, maskable/adaptativos) para apps web, de escritorio y móviles. |

---

## 5. Ciencia de Datos y Optimización SQL

Capacidades analíticas para optimización de consultas en bases de datos, perfilado de datos y diseño de paneles ejecutivos.

| Componente | Tipo | Responsabilidad y Capacidades |
|---|---|---|
| **`ami-data-scientist`** | Agente | Orquestador maestro para Datos y SQL. Coordina análisis exploratorio, auditoría de sesgos en datos, optimización de consultas SQL y dashboards analíticos. |
| **`ami-optimize-sql`** | Skill | Escribe y optimiza consultas SQL en los principales motores, diagnostica antipatrones de ejecución, recomienda índices y refactoriza joins en CTEs limpios. |
| **`ami-build-dashboard`** | Skill | Construye paneles web interactivos y visualizaciones estadísticas en Python a partir de datasets analíticos y KPIs. |
