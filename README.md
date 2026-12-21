# ListenLab Studio (Agentic Listening Studio)

A closed-loop, multi-agent web application for CEFR-calibrated L2 listening pedagogy, powered by Gemini.

## Multi-Agent Architecture
- **Corpus & Calibration Agent:** Adapts listening passages to CEFR levels (A1–C2) with audio preview support.
- **Pedagogical Quality Critic Agent:** Audits lexical/syntactic calibration (including A1 sentence-length constraints) and logs verification or auto-repair traces.
- **Task Architect Agent:** Generates and updates pre-, while-, and post-listening blueprints, including teacher steering directives.
- **SLA Diagnostic & Remediation Agent:** Classifies learner breakdowns, builds targeted micro-drills with audio chunks, and recommends bounded CEFR progression.

## Core Workflows
- **Teacher Studio:** Select and curate passages (Step 1), steer and edit task blueprints (Step 2), and manage companion notes/publishing (Step 3).
- **Student Workspace:** Complete listening and gap-fill tasks, inspect the Agent Orchestration Trace where exposed, and practice with remediation drills.

## Project Structure
- `public/` — Static assets (including `login-bg.jpg` for the sign-in screen).
- `src/utils/agenticEngine.ts` — Agent orchestration, calibration, critic checks, and SLA logic.
- `src/components/ListeningWorkspace.tsx` — Student listening and remediation workspace.
