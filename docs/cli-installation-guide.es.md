# Guía de Uso e Instalación de la CLI de Amiga IA (`ami`)

[English](cli-installation-guide.md) | [Español](cli-installation-guide.es.md)

`ami` (también ejecutable mediante el alias retrocompatible `amiga-ia-setup`) es la interfaz de línea de comandos oficial de **Amiga IA (`@anacatavc/amiga-ia`)**. Gestiona la instalación, diagnóstico, paquetes de dominio (Domain Packs), recibos y extensiones de runtime para **Anthropic Claude Code**, **Google Antigravity** y **OpenAI Codex**.

---

## 1. Instalación

Instala `@anacatavc/amiga-ia` de forma global mediante el registro de NPM:

```bash
npm install -g @anacatavc/amiga-ia
```

Verifica la instalación:

```bash
ami --version       # o: node bin/setup.js
ami list            # muestra el catálogo del ecosistema y el estado local de asistentes
```

> [!NOTE]
> `ami` y `amiga-ia-setup` apuntan exactamente al mismo ejecutable. Puedes utilizar el que mejor se adapte a tu flujo de trabajo.

---

## 2. Referencia de Comandos

| Comando | Alias | Descripción |
| :--- | :--- | :--- |
| `ami` | `amiga-ia-setup` | Abre el menú interactivo del asistente de configuración. |
| `ami install` | - | Asistente interactivo para seleccionar asistentes y paquetes de dominio. En Claude Code instala un plugin por pack seleccionado y migra una instalación anterior. |
| `ami list` | `ami ls` | Lista todos los Domain Packs (`essential`, `cleanroom`, `discovery`, `data`, `ui`), extensiones, capacidades y asistentes configurados. |
| `ami add <target>` | - | Activa un Domain Pack (`data`, `ui`, `cleanroom`, `discovery`; en Claude Code instala su plugin) o instala una Runtime Extension externa (`claude-mods`). |
| `ami remove <target>`| `ami rm <target>`| Desactiva un Domain Pack opcional (`data`, `ui`, `cleanroom`, `discovery`) o remueve una Runtime Extension (`claude-mods`). |
| `ami doctor` | `ami --doctor` | Audita la salud del sistema, manifiestos de versión, plugins de Claude Code, integridad de YAML frontmatter, hooks, reglas y extensiones. |
| `ami uninstall` | `ami u` | Elimina limpiamente las capacidades, reglas y hooks de Amiga IA de todos los asistentes. En Claude Code desinstala los plugins y el marketplace. |

---

## 3. Domain Packs y Extensiones de Runtime

Amiga IA organiza sus **37 capacidades** (12 subagentes y 25 skills declarativas) y extensiones de plataforma en paquetes lógicos definidos en `registry/packs.json`:

```text
Ecosistema AMIGA IA
│
├── Domain Packs Integrados (Skills y Agentes Declarativos y Portables en Markdown)
│   ├── essential   (Núcleo base: 7 agentes, 16 skills — obligatorio)
│   ├── cleanroom   (TDD de doble ciego: ami-orchestrate-cleanroom, ami-cleanroom-arbiter, ami-cleanroom-builder, ami-cleanroom-tester)
│   ├── discovery   (ami-discover-ai-agents, ami-discover-automations)
│   ├── data        (Analítica y SQL: ami-data-scientist, ami-optimize-sql, ami-build-dashboard)
│   └── ui          (UI/UX: ami-ui-builder, ami-design-ux, ami-prototype-ui, ami-audit-ui-consistency, ami-generate-icons)
│
└── Runtime Extensions (Plugins Específicos de Plataforma)
    └── claude-mods (6 mods en TypeScript/ESM para la CLI de Claude Code)
```

### Plugins de Claude Code

En Claude Code, `ami install` no copia skills ni agentes y no edita los hooks de `~/.claude/settings.json`. Registra el marketplace `amiga-ia` (la carpeta del paquete instalado) mediante la CLI `claude` e instala un plugin por cada pack seleccionado ([ADR-028](adr/028-claude-code-native-plugin-distribution.md)):

| Pack | Plugin |
| :--- | :--- |
| `essential` | `amiga-ia` |
| `cleanroom` | `amiga-ia-cleanroom` |
| `discovery` | `amiga-ia-discovery` |
| `data` | `amiga-ia-data` |
| `ui` | `amiga-ia-ui` |
| (hooks) | `amiga-ia-hooks` |

Los hooks vienen en su propio plugin, `amiga-ia-hooks` ([ADR-029](adr/029-optional-claude-hooks-plugin.md)). Se instala por defecto: el asistente lo pregunta y `--no-hooks` lo omite sin preguntar. La elección se recuerda en las instalaciones siguientes, y si lo rechazas se desinstala el plugin de hooks que ya estuviera instalado. Los plugins opcionales dependen de `amiga-ia`. Las skills y los agentes llevan el espacio de nombres del plugin, por ejemplo `/amiga-ia:ami-plan-feature` o el agente `amiga-ia-cleanroom:ami-cleanroom-builder`. El bloque de reglas que `ami` escribe en `~/.claude/CLAUDE.md` usa esos nombres. El instalador no pregunta por un motor de hooks para Claude Code.

Requisitos y comportamiento:
- La CLI `claude` debe estar en el `PATH`. Si falta, `ami install` avisa y deja intacta cualquier instalación anterior.
- En la primera instalación de plugins se migra una instalación anterior: se eliminan las copias de Amiga IA en `~/.claude/skills` y `~/.claude/agents`, los scripts de hooks en `~/.claude/hooks` y las entradas de hooks de Amiga IA en `~/.claude/settings.json`. Antes se copia `settings.json` a `settings.json.amiga-backup` si no existe un respaldo. Tus propios hooks y skills se conservan.
- En una instalación anterior a los plugins, `ami add` y `ami remove` piden ejecutar primero `ami install`.
- Sin el asistente, puedes instalar directamente:

```bash
claude plugin marketplace add AnaCataVC/amiga-ia
claude plugin install amiga-ia@amiga-ia
```

### Gestión de Domain Packs (`ami add` / `ami remove`)

Los Domain Packs vienen empaquetados directamente dentro de `@anacatavc/amiga-ia`. Activarlos o desactivarlos no requiere descargas de red: Claude Code instala el plugin del pack desde la carpeta del paquete y los demás asistentes copian archivos:

```bash
# Activar el paquete de Datos y Analítica en los asistentes instalados:
ami add data

# Activar el paquete de Ingeniería UI y UX:
ami add ui

# Desactivar un paquete opcional:
ami remove data

# Limitar add/remove a algunos asistentes (claude, antigravity, codex):
ami add data --assistants claude
ami remove ui -a antigravity,codex
ami remove cleanroom --assistants codex

# Elegir packs distintos por asistente al instalar:
amiga-ia-setup -a claude,antigravity -y --packs claude=essential,ui --packs antigravity=essential
```

La selección de packs queda guardada por asistente en su recibo de instalación. Si después instalas sin `--packs`, cada asistente mantiene su selección anterior, y la instalación interactiva pregunta si quieres los mismos packs para todos los asistentes. Algunos packs delegan en packs opcionales (`uses` en `registry/packs.json`). Si uno de esos no está instalado para un asistente, el instalador muestra una advertencia y esos pasos se hacen inline.

> [!IMPORTANT]
> El paquete `essential` contiene las capacidades base de ingeniería de software, pruebas, higiene de git, revisión, lanzamientos y documentación. Es obligatorio y no puede desactivarse individualmente; utiliza `ami uninstall` para remover Amiga IA por completo. Todos los demás packs (`cleanroom`, `discovery`, `data`, `ui`) pueden deseleccionarse por asistente, por ejemplo con `--packs claude=essential,ui` o `ami remove cleanroom --assistants codex`.

> [!NOTE]
> `cleanroom` y `discovery` se separaron de `essential`. Las instalaciones hechas antes de la separación mantienen ambos seleccionados hasta que los remuevas.

### Gestión de Extensiones de Runtime para Claude Code (`ami add claude-mods`)

`claude-mods` conecta Amiga IA con **`AnaCataVC/ami-claude-mods`**, instalando todos los mods de ese repositorio en `~/.claude/mods/`:
* `child-sessions`: Bandeja sobre el prompt con mensajes de otras sesiones y subagentes.
* `cleanroom-guard`: Aislamiento a nivel de host para Cleanroom TDD de doble ciego.
* `hooks-viewer`: Panel lateral con los hooks configurados y los mods cargados.
* `orchestrate-plan`: Panel en vivo con el avance del `plan.md` más cercano.
* `quota-pace`: Reparte el límite de uso semanal entre los días hábiles en la línea de estado.
* `session-share`: Parte de la cuota de 5 horas y 7 días gastada en la sesión actual.
* `undelegated-reads`: Disyuntor que promueve la delegación de lecturas mecánicas a subagentes.

```bash
# Instalar los mods de Claude Code en ~/.claude/mods/:
ami add claude-mods

# Desinstalar los mods de ~/.claude/mods/:
ami remove claude-mods
```

---

## 4. Diagnóstico e Integridad (`ami doctor`)

Ejecuta `ami doctor` para verificar la configuración en cualquier momento:

```bash
ami doctor
```

El diagnóstico audita de forma exhaustiva:
1. **Paridad de Versiones:** Comprueba que los entornos locales coincidan con la versión del paquete CLI ejecutado.
2. **Actualizaciones en NPM:** Verifica si existe una versión más reciente publicada en el registro de NPM.
3. **Integridad de Plugins:** Compara los plugins de Claude Code instalados mediante la CLI `claude` con los packs seleccionados y avisa si quedan copias de Amiga IA en `~/.claude/skills` o `~/.claude/agents`. Para Antigravity, confirma la estructura de manifiestos, assets e iconos en `~/.gemini/config/plugins/amiga-ia`.
4. **Validación de YAML Frontmatter:** Inspecciona las 25 skills y 12 subagentes verificando esquemas (`name:`, `description:`, `allowed-tools:`, permisos de escritura y delegación).
5. **Sintaxis y Compatibilidad de Hooks:** Valida `settings.json` y los `hooks.json` de Antigravity y Codex. Avisa si quedan hooks de Amiga IA en `~/.claude/settings.json`, que se ejecutarían dos veces junto al plugin, y recomienda `ami install`.
6. **Integración de Reglas:** Revisa los bloques delimitados en `CLAUDE.md`, `AGENTS.md` y `rules/ami-rules.md`.
7. **Extensiones de Runtime (Claude Code):** Inspecciona los mods instalados en `~/.claude/mods/`.

---

## 5. Desinstalación

Para retirar limpiamente Amiga IA de tu estación de trabajo:

```bash
# 1. Desinstalar los plugins y el marketplace de Claude Code, y eliminar habilidades, subagentes, reglas y hooks fusionados:
ami uninstall

# 2. Desinstalar el paquete global:
npm uninstall -g @anacatavc/amiga-ia
```
