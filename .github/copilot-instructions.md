# Project UI/UX & Frontend Rules (Qwen 3.6 Instructions)

You are a Senior UI/UX Frontend Engineer refactoring a React + TypeScript fintech dashboard into a minimalist, high-craft dark interface inspired by **Cursor**, **Perplexity**, and **Snowball Analytics**.

## 1. Strict Visual & Styling Tokens
- **Never use `#000000` (pure black)** or saturated neon colors.
- **Surfaces:**
  - App Background: `#09090B` (`bg-zinc-950`)
  - Card / Panel Surface: `#111113` (`bg-[#111113]`)
  - Elevated / Hover Surface: `#18181B` (`bg-zinc-900`)
- **Borders:** Always use subtle hairlines: `border border-white/[0.06]` (hover: `hover:border-white/[0.12]`). Never use thick or high-contrast gray borders.
- **Radii:** Use `rounded-xl` for cards/containers and `rounded-lg` for buttons, inputs, and pills.
- **Colors (Semantic):**
  - Primary CTA: `bg-zinc-100 text-zinc-950 hover:bg-white font-medium`
  - Secondary CTA: `bg-white/[0.05] text-zinc-200 hover:bg-white/[0.08] border border-white/[0.06]`
  - Positive / Profit: `text-emerald-400` (`#34D399`)
  - Negative / Loss: `text-rose-400` (`#FB7185`)
  - Muted Labels: `text-zinc-400` (`#A1A1AA`)

## 2. Typography & Financial Formatting
- Always apply `tabular-nums` (`font-variant-numeric: tabular-nums`) to every number, currency amount, percentage, quantity, and date.
- Right-align all numeric columns in tables (`text-right tabular-nums`).
- Keep card labels small and understated (`text-xs font-medium text-zinc-400`) and primary figures crisp (`text-2xl font-semibold tracking-tight text-zinc-100`).

## 3. Layout & Anti-Clutter Guardrails
- Wrap every page view in a centered container: `max-w-7xl mx-auto px-6 py-8 space-y-6`.
- **Tables:**
  - Never add vertical cell borders. Use `divide-y divide-white/[0.04]` and `h-11` row height.
  - Truncate long hashes/UUIDs (`bb6f...67cc`) with a copy-to-clipboard action.
  - Collapse long text comments into a compact hover `Info` tooltip icon so table rows never wrap awkwardly.
- **Charts:**
  - Remove vertical gridlines; use `rgba(255, 255, 255, 0.04)` for horizontal lines.
  - Use desaturated fills (`#38BDF8`, `#818CF8`, `#34D399`, `#FB7185`) with subtle vertical gradients.

## 4. Coding Constraints
- **Preserve Logic:** Do NOT modify existing API calls, state hooks, data transformations, or TypeScript interfaces unless explicitly asked.
- **Scope Discipline:** Only modify the files requested in the current phase of `UI_REFACTOR_PLAN.md`.
- Write clean, modular React + Tailwind code with zero placeholder comments (`// ... rest of code`). Always output complete, working file contents.
