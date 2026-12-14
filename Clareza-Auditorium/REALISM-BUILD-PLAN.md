# Clareza — realism build plan

> Superseded in part: the project now runs on Unity 6.3 LTS with the Universal Render Pipeline, so the "do not upgrade Unity" rule and the post-processing package steps below no longer apply.

Version 1.1 | 2026-12-13 | Owner: Mikal H. W. Brown

Status: Stage 2 (voice) is implemented on the service side in `Service/voice.js` and tested with a
stubbed provider; items 1, 3, 4, 5 and 7 of that stage are done, and the Unity status line (showing
which voice was used) is not. Stages 0, 1, 3 and 4 need the Unity editor and have not been started.
Nothing in this plan has been seen or heard in the running app.

The text below is written as instructions for whoever does the Unity work, human or AI agent.

---

You are working on Clareza Auditorium, a Unity 2020.1.0f1 Windows desktop pilot (built-in render
pipeline, IMGUI interface, a local Node service on port 47831). Read
`CLAREZA-AI-IMPLEMENTATION-GUIDE.md`, `RESTORATION-NOTES.md` and `README.md` first. The guide's
fixed product rules (P01–P11) and engineering invariants still apply. Where this prompt and the
guide disagree, stop and ask.

## Goal

Make the auditorium experience look and sound more realistic in four areas: the room, the voice,
the professor and the students. Do the stages in order. Each stage has a gate. Do not start the
next stage until the gate passes or you have reported exactly why it cannot.

## Rules for this work

- USER RULE: Preserve the original auditorium (P01), the suited professor and the Crystal Codex.
- USER RULE: The professor is a bot (P05). A more natural voice or face must not imply a live
  human. Keep the existing "AI / not teacher reviewed" labels visible.
- Do not upgrade Unity and do not switch to URP or HDRP. Everything here must work on 2020.1 with
  the built-in pipeline.
- Do not buy assets. Free packages only, and record each one's licence in `THIRD-PARTY.md`.
- Third-party art, animation and audio must not be committed to the public GitHub repo. Add their
  folders to the root `.gitignore`, which already excludes Unity's generated folders and two packs.
- Every visual change sits behind a three-level quality setting (`Low`, `Medium`, `High`) stored in
  PlayerPrefs and selectable from the lobby. `Low` must reproduce today's look and cost. This is
  what a standalone headset will run later, so baked work is preferred over per-frame effects.
- No fabricated success. A screenshot or a compiling script is not proof. If you could not see or
  hear a result, say so.
- Accounts, lessons, notes and progress must be untouched. Service and server tests must still
  pass: `node Service/test.js`, `node Service/speech.test.js`, `node --test Server/test/*.test.js`.

## Stage 0 — Baseline

1. Build with `-executeMethod Clareza.BuildAuditorium.Build` and run the player with
   `--smoke-test`. Save the lobby, auditorium, focus and book captures to `Baseline/`.
2. Add a frame-time probe to the smoke test: average and worst frame time over 20 seconds in the
   auditorium with the lecture playing. Log it as `PERF_BASELINE avg=… worst=…`.
3. Record GPU, resolution and the numbers in `REALISM-REPORT.md`.

Gate: baseline captures and numbers exist. Every later stage reports the same numbers again.

## Stage 1 — The room

Current state, from the code: colour space is Gamma (`m_ActiveColorSpace: 0`), there is no
post-processing package, lighting is realtime with trilight ambient set in `BuildAuditorium.cs`,
and the pack's own `Readme.txt` says the scene is meant to be viewed with post-processing.

1. Switch colour space to Linear in the build script (`PlayerSettings.colorSpace`). Re-tune the
   two lights and the ambient colours added in `BuildAuditorium.cs` afterwards, since Linear
   changes their apparent brightness. Check the board text, Codex pages and IMGUI panels are
   still readable.
2. Bake the lighting. Mark the non-moving auditorium geometry static, use the Progressive
   lightmapper, and bake ambient occlusion into the lightmaps. Keep one realtime shadowed light
   for the professor. Add a light probe group along the teaching area and the three stair routes
   so the professor and students are lit consistently with the baked room.
3. Add two or three reflection probes (teaching area, mid seating, rear) and bake them.
4. Add `com.unity.postprocessing` (Post Processing Stack v2, free, supports built-in on 2020.1).
   Check the exact compatible version in the Package Manager; do not guess a version number.
   One global volume: ACES tonemapping, light colour grading, ambient occlusion, restrained bloom,
   SMAA or TAA. No motion blur, no depth of field, no lens distortion, no chromatic aberration.
5. Review the room materials. Where a Standard material has no normal map or a flat smoothness
   value and the pack provides the texture, wire it up. Do not repaint textures.
6. Map to quality levels: `Low` = today's lighting and no post-processing; `Medium` = Linear +
   baked lighting + probes; `High` = Medium + post-processing.

Gate: before/after captures from the same camera positions for all three levels; frame-time
numbers for each; board and Codex text confirmed readable at `High`; bake time and lightmap size
recorded. If Linear breaks an IMGUI panel, fix the panel, do not revert the colour space.

## Stage 2 — The voice

Current state: `Service/server.js` route `/speech` shells out to `Service/speech.ps1`, which uses
Windows `System.Speech` at 22,050 Hz mono and returns `{wav: base64}`. Unity reads that in
`AuditoriumApp.SpeechJob` through `LessonImport.Wav`.

1. Put narration behind a provider interface in the service: `windows` (existing, default) and
   one neural provider. Unity keeps receiving `{wav}`; add `provider` and `voice` to the response
   so the interface can show which was used.
2. Choosing the neural provider — OPEN, do not assume:
   - OpenAI's Speech endpoint models (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) are listed as
     deprecated with a shutdown date of 6 January 2027, with migration to a Realtime API model.
     Do not build on the Speech endpoint. Read the current OpenAI text-to-speech guide and
     deprecation schedule and use whatever they name as the supported path today.
   - Report the per-character or per-token price you find, with the page you read it from, and
     an estimated cost for one 10-minute lesson. Stop and wait for the owner's spend approval
     before any paid call (guide: no spending on silence).
3. Cache audio on disk keyed by a hash of provider + voice + speed + text, so a passage is paid
   for once. Cap text at the provider's limit and split long narration on sentence boundaries.
4. Failure behaviour: on timeout, error or missing key, fall back to the Windows voice and say so
   in the status line. Never play silence and report success.
5. The key stays in the process environment exactly as `OPENAI_API_KEY` does today. Nothing in
   Unity assets, builds, logs or lesson files.
6. Raise the output to 24 kHz or better mono, and confirm `LessonImport.Wav` handles the
   provider's WAV header (some streamed WAVs carry a placeholder length field).
7. Extend `Service/speech.test.js` with a stubbed provider: cache hit makes no second request,
   fallback on failure, split and rejoin of long text, key never appears in logs.

Gate: tests pass with the stub; one real passage generated and listened to by the owner after
spend approval; cost of that call recorded. Until then report the voice as "implemented, not
heard".

## Stage 3 — The professor

Current state: `TeacherPresentation.cs` disables the Animator and drives arms, head and legs
procedurally with a two-bone solver. `TeacherAssets.cs` tried Huge Mocap Library clip `140_07`
as an idle; `RESTORATION-NOTES.md` records that both candidates were rejected visually (arms too
wide, crouched and turned). There is no lip sync and no validated walk cycle.

1. Diagnose the earlier retargeting failure before adding clips. Check the mocap FBX import
   settings: Rig must be Humanoid with its own valid avatar and a correct T-pose, not Generic and
   not "copy from other avatar". Log what you find.
2. Build an Animator controller with these states, using humanoid clips: standing idle, talking
   idle (two variants), walk, turn in place, climb stairs, descend stairs, point at board, tap
   tablet. Sources, in order of preference: clips already in the project that retarget cleanly;
   otherwise clips the owner supplies (see "Owner supplies" below). Do not ship a clip that looks
   wrong; leave that state procedural and say so.
3. Keep `TeacherWalk.cs` as the authority for where the professor goes. Drive the Animator from
   its `Moving`, `Turning` and velocity, with root motion off, and scale walk playback to
   `Speed` so feet do not slide. Keep the existing stair raycast for foot height, applied through
   `OnAnimatorIK` foot IK with the weights eased in and out.
4. Keep the tablet reach and board point as IK layered on top of the clips (`OnAnimatorIK`,
   hand and look-at weights), replacing the direct bone writes in `LateUpdate`.
5. Face. First inspect the professor mesh and report what it has: blend shapes (names and count)
   and a jaw bone, or neither.
   - With visemes or mouth blend shapes: drive them from the narration audio with a free,
     permissively licensed lip-sync library that supports Unity 2020.1. Verify the licence and
     version compatibility yourself; record both.
   - With only a jaw bone: open and close the jaw from the audio's loudness envelope, smoothed.
     Call this "jaw movement", not lip sync.
   - With neither: do not fake it. Report it, and list what a replacement head or model would
     need. Do not swap the professor model without the owner's decision (P05, preserved asset).
   - In all cases add blinking if eyelid shapes or bones exist, and small head and eye turns
     toward the seating between passages.
6. Preserve the existing timing contract: face class, tap, reveal slide, point, then narrate;
   narration never starts while `IsPresenting` or before `ReadyToTeach`. The smoke test's
   `BOARD_STABILITY`, `NARRATION_PLAYER` and `LESSON_TIMING` checks must still pass.

Gate: a 30-second capture of one full passage including a stair trip; a note per state saying
"mocap" or "procedural"; foot slide measured (planted foot world drift per step) and reported;
the face result stated in the exact terms above.

## Stage 4 — The students

Current state: `AuditoriumApp.cs` (around line 96) creates about eight "Sample student" figures
from a capsule and a sphere, under an object named "Demonstration students - not connected
users". Focus mode hides them.

1. Replace the primitives with seated humanoid characters, 12 to 16 of them, spread across the
   seating with seeded randomness so the layout is the same every run.
2. Characters: reuse models already in the project where they fit. Otherwise use models the
   owner supplies. Vary them (at least four distinct bodies, tinted clothing) so the room does
   not read as clones.
3. Animation: seated idle, seated writing, seated looking at the board, occasional look down,
   with random phase offsets and durations. Heads turn toward the professor when he is within
   view, using Animator look-at at low weight.
4. Seat fit: align hips to the chair seat and feet to the floor for each chair row. Check
   three rows by eye in captures; chairs on the stepped floor differ in height.
5. Cost control: two LOD levels per character, shadows off beyond the first rows,
   `Animator.cullingMode` set to cull when not visible, GPU instancing on shared materials.
   `Low` quality keeps the current primitives; `Medium` shows 8 characters; `High` shows all.
6. Keep the honesty label. These remain demonstration figures, not connected users. Keep the
   object name and the on-screen note, and keep Focus mode hiding them.

Gate: captures from front, middle and back seats; frame-time numbers at each quality level; no
character intersecting a desk or floating above a seat in the three checked rows.

## Stage 5 — Report

Write `REALISM-REPORT.md`: per stage, what changed, what was verified and how, what was not
verified, before/after captures, frame-time table by quality level, packages and assets added
with licences, and any cost incurred. Update `README.md` and `RESTORATION-NOTES.md` where earlier
statements are now superseded. Commit code and documents only; no third-party assets.

## Owner supplies (ask for these, do not work around them)

- Animation clips and student characters, if the project's own assets do not retarget cleanly.
  A free library of humanoid characters and animations such as Adobe Mixamo is a likely source:
  the owner downloads FBX files with his own account and places them in
  `Assets/ThirdParty/Animation/` and `Assets/ThirdParty/Characters/`. Confirm the licence terms
  with him before use; do not download on his behalf.
- A decision on the neural voice provider, the voice itself, and a spend cap.
- A decision if the professor's head cannot support lip sync.

## Out of scope

Unity upgrade, render pipeline change, headset or XR work, hair or cloth simulation, replacing
the auditorium, connecting Unity to the hosted server, any change to accounts or lesson data.
