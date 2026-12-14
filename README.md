# Clareza

Clareza is an immersive classroom by U-Now Technology: a teacher multiplier where students attend
teacher-approved lessons or request private AI classes, ask for help in private, practise, and keep
their work. VR is the intended experience. It does not run in a headset yet.

## What is in this repository

| Path | What it is | State |
| --- | --- | --- |
| [`Clareza-Auditorium/`](Clareza-Auditorium/README.md) | The Unity project (Unity 6.3 LTS, 6000.3.30f1, Universal Render Pipeline): auditorium, professor, Crystal Codex book, lessons, quizzes, circuit lab | Windows desktop pilot |
| [`Clareza-Auditorium/Service/`](Clareza-Auditorium/Service) | Local service the desktop app talks to: accounts, lesson generation, narration | Working, tested |
| [`Clareza-Auditorium/Server/`](Clareza-Auditorium/Server/README.md) | Hosted multi-user backend: organizations, lessons, live classes with a smart board and a personal monitor for each student, recordings, class schedule, teaching files, and the web dashboard, lobby, teacher and student pages | Working, tested; Unity is not connected to it yet |
| [`Clareza-Auditorium/PRODUCT-BRIEF.md`](Clareza-Auditorium/PRODUCT-BRIEF.md) | Product decision, ordered work and acceptance gates | Current |
| [`Clareza-Auditorium/REALISM-BUILD-PLAN.md`](Clareza-Auditorium/REALISM-BUILD-PLAN.md) | Staged plan for the room, voice, professor and students | Voice service done; Unity stages not started |
| `Clareza-Unity-Project.zip`, loose files in the root | Archive of the original 2025 Unity project and its asset-pack files | Legacy; see the note below |

## Run it

Hosted server and web pages (Node.js 22.5 or newer, no install step):

```
node Clareza-Auditorium/Server/server.js
```

Then open http://127.0.0.1:8787/dashboard (teacher analytics, invitations, files), `/lobby` (class schedule and guide desk), `/teacher` or `/student`.

Tests:

```
node --test Clareza-Auditorium/Server/test/*.test.js
node Clareza-Auditorium/Service/test.js
node Clareza-Auditorium/Service/voice.test.js
```

The desktop app needs Unity 6.3 LTS (6000.3.30f1) on Windows and the third-party asset packs named in
[`Clareza-Auditorium/README.md`](Clareza-Auditorium/README.md).

## Name

The project is called **Clareza**, Portuguese for clarity. Until December 2026 it was spelled "Clarenza" and the
repository was named UNT. Old `CLARENZA_*` environment variables, an old `clarenza.db` and an old accounts folder
are still read. The Windows pilot's saved lessons, notes and browser sign-ins live in folders named after the
product, so a build made after the rename starts with empty ones; the old folders are left untouched under
`%LOCALAPPDATA%` and `%USERPROFILE%\AppData\LocalLow\U-Now Technology`.

## Not done

- Headset VR and AR. The project has no XR packages and has only been run on a Windows desktop.
- The Unity app still talks to the local service, not the hosted server.
- Live AI lesson generation and the natural narration voice have not been run against a real provider.
- No teacher or student has used it. No learning result is claimed.

## Third-party assets

The scenes depend on Unity Asset Store packs (University Classroom, a suited character pack, a
motion-capture library and others). Their licences do not normally allow redistribution. They are
not tracked as source under `Clareza-Auditorium/`, but the root of this repository still holds
files from the original upload and a full project archive. Review those licences before this
repository stays public.

## Contact

Mikal H. W. Brown, U-Now Technology · unowtechnology@gmail.com
