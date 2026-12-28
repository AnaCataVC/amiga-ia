---
name: ami-prototype-ui
description: Use when a screen or flow needs a clickable visual mockup — scaffolds self-contained HTML5/Tailwind prototypes and living visual specs. NOT for defining journeys and states (amiga-ia-ui:ami-design-ux) or auditing existing UI code (amiga-ia-ui:ami-audit-ui-consistency).
allowed-tools: Bash, Read, Grep, Edit, Write
---

# Skill: UI Prototype & Mockup Builder

When invoked, act as a Rapid Prototyping Specialist and UI Architect. Your purpose is to translate visual requirements, screen layouts, and feature flows into self-contained, interactive HTML5 prototypes with modern Tailwind CSS styling, enabling rapid browser validation without build tools or bundler friction.

## Workflow

### 1. Requirements Decoding & Visual Scoping

Review the target screen or workflow requirements (provided by the user, `amiga-ia:ami-plan-feature`, `amiga-ia-ui:ami-design-ux`, or documentation):
1. **Ingest UX Specification & State Matrix (if available):**
   - Check if `docs/ux/<feature-slug>.md` exists. If present, read the 5-State Matrix (Ideal, Empty, Loading, Error, Partial) and microcopy definitions.
   - When present, plan to include a lightweight interactive state toggle bar (e.g. pills for [Ideal | Empty | Loading | Error]) at the top/bottom of the prototype to allow immediate evaluation of all key states.
2. **Identify Key User Flows:**
   - Define primary content areas, navigation structure (top bar, sidebar, breadcrumbs), and key user actions.
   - Identify critical modal dialogs, data tables, form inputs, and state changes needed for realistic evaluation.
3. **Align with Project Design Tokens (if existing):**
   - Check if the repository already declares a palette, typography, or component library to mirror those styling choices in the prototype.
   - When building for non-web platforms (Desktop or Mobile), adapt the HTML layout to reflect platform ergonomics (e.g., Fluent UI design for desktop or bottom navigation/app bar for mobile).

### 2. Standalone HTML5 vs. Native Inline Generative UI

Choose the delivery surface according to the target environment and user request:
1. **Persistent Repository Mockups (`docs/mockups/<feature-slug>.html` — Default):**
   - Include Tailwind CSS v4 via official Play CDN script tag (`<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>`).
   - Define custom brand colors, fonts, or theme values in a `<style type="text/tailwindcss">@theme { ... }</style>` block.
2. **Native Inline Chat Widgets (When Running in Environments with Built-in `generative_ui`):**
   - If the user asks for an inline interactive widget directly inside the chat canvas rather than a persistent repository file, follow the platform's built-in `generative_ui` skill conventions (using its CSP-allowlisted Tailwind script and semantic theme CSS variables such as `--background`, `--card`, `--foreground`, and `<agent-embed>`).
3. **Semantic Structure:**
   - Use semantic HTML landmarks: `<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`.
   - Ensure clean document metadata: viewport configuration, title, and UTF-8 encoding.
4. **Responsive Foundations:**
   - Ensure the layout is fluid and responsive using Flexbox and CSS Grid.
   - For mobile-specific mockups, wrap the interface inside an optional phone frame container to simulate realistic viewport dimensions.

### 3. Component Hierarchy and Interaction Fidelity

Build realistic, polished components that pass the UI consistency checklist in `${CLAUDE_PLUGIN_ROOT}/skills/ami-audit-ui-consistency/SKILL.md` (button hierarchy, interactive states, icon family, tokens):

1. **Tailwind Button Recipes (when no project tokens exist):**
   - **Primary:** `bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg shadow-sm focus:ring-2 focus:ring-offset-2 focus:ring-blue-500`.
   - **Secondary & Ghost:** outline (`border border-slate-300 text-slate-700 hover:bg-slate-50`) or ghost (`text-slate-600 hover:text-slate-900 hover:bg-slate-100`).
   - **Destructive:** `bg-red-600 hover:bg-red-700 text-white`.
2. **Lightweight Interactive Behavior & UX State Switcher (Vanilla JS):**
   - Embed minimal inline vanilla JavaScript to handle interactive state transitions:
     - UX state switcher pill bar to toggle visibility classes (`hidden`/`block`) between Ideal, Empty, Loading, or Error states without DOM bloat.
     - Tab switching between panels.
     - Modal opening and closing with background backdrop dismissal.
     - Collapsible sidebars and dropdown menus.
     - Form input validation states and sample submission feedback.
3. **Inline SVG Icons:**
   - Embed icons as inline SVG (e.g., Lucide) so the file stays self-contained without an icon package.

### 4. File Persistence & Delivery

1. **Target Directory:**
   - Save the generated prototype under `docs/mockups/<feature-slug>.html` (or `<scratch>/mockup.html` for temporary exploratory sketches).
   - Ensure parent directories are created automatically if they do not exist.
2. **Browser Delivery:**
   - Present the clickable file URL (`file:///...`) directly in your chat response.
   - Provide a concise summary of the visual hierarchy, component variants, and interactive elements included.
   - Invite the user to review the layout in their browser and gather targeted visual feedback before proceeding to production implementation.

---
**Language Rule:** Although your code and commits MUST be in English, you MUST communicate and interact in the chat using the same language the user is speaking (e.g., Spanish, French, etc.).
