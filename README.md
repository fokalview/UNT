# Clarenza

Clarenza is an immersive classroom by U-Now Technology: a teacher multiplier where students attend
teacher-approved lessons or request private AI classes, ask for help in private, practise, and keep
their work. VR is the intended experience. It does not run in a headset yet.

## What is in this repository

| Path | What it is | State |
| --- | --- | --- |
| [`Clarenza-Auditorium/`](Clarenza-Auditorium/README.md) | The Unity project (2020.1.0f1): auditorium, professor, Crystal Codex book, lessons, quizzes, circuit lab | Windows desktop pilot |
| [`Clarenza-Auditorium/Service/`](Clarenza-Auditorium/Service) | Local service the desktop app talks to: accounts, lesson generation, narration | Working, tested |
| [`Clarenza-Auditorium/Server/`](Clarenza-Auditorium/Server/README.md) | Hosted multi-user backend: organizations, lessons, live classes with a smart board and a personal monitor for each student, recordings, class schedule, teaching files, and the web dashboard, lobby, teacher and student pages | Working, tested; Unity is not connected to it yet |
| [`Clarenza-Auditorium/PRODUCT-BRIEF.md`](Clarenza-Auditorium/PRODUCT-BRIEF.md) | Product decision, ordered work and acceptance gates | Current |
| [`Clarenza-Auditorium/REALISM-BUILD-PLAN.md`](Clarenza-Auditorium/REALISM-BUILD-PLAN.md) | Staged plan for the room, voice, professor and students | Voice service done; Unity stages not started |
| `Clarenza-Unity-Project.zip`, loose files in the root | Archive of the original 2025 Unity project and its asset-pack files | Legacy; see the note below |

## Run it

Hosted server and web pages (Node.js 22.5 or newer, no install step):

```
node Clarenza-Auditorium/Server/server.js
```

Then open http://127.0.0.1:8787/dashboard (teacher analytics, invitations, files), `/lobby` (class schedule and guide desk), `/teacher` or `/student`.

Tests:

```
node --test Clarenza-Auditorium/Server/test/*.test.js
node Clarenza-Auditorium/Service/test.js
node Clarenza-Auditorium/Service/voice.test.js
```

The desktop app needs Unity 2020.1.0f1 on Windows and the third-party asset packs named in
[`Clarenza-Auditorium/README.md`](Clarenza-Auditorium/README.md).

## Not done

- Headset VR and AR. The project has no XR packages and has only been run on a Windows desktop.
- The Unity app still talks to the local service, not the hosted server.
- Live AI lesson generation and the natural narration voice have not been run against a real provider.
- No teacher or student has used it. No learning result is claimed.

## Third-party assets

The scenes depend on Unity Asset Store packs (University Classroom, a suited character pack, a
motion-capture library and others). Their licences do not normally allow redistribution. They are
not tracked as source under `Clarenza-Auditorium/`, but the root of this repository still holds
files from the original upload and a full project archive. Review those licences before this
repository stays public.

## Contact

Mikal H. W. Brown, U-Now Technology · unowtechnology@gmail.com
