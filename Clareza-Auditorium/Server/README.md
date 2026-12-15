# Clareza hosted service

A multi-tenant backend for Clareza: organizations (teams), org-scoped lessons with the same
draft / approve / version rules as the local pilot, shared class sessions, recordings that anyone
with access can replay at their own pace, shared questions, teacher insights, a build log per
lesson, and a job queue for lesson generation.

It sits beside the local Windows pilot. `Service/` (the local bridge on port 47831) is unchanged. The Unity app's hall
talks to this server: sign-in, the hall, friends, parties, private meetings and voice (WebRTC, the same as the web
lobby), so people in the app and in a browser meet in one hall. `Start-Clareza.ps1` starts it on this computer.

## Run

Requires Node.js 22.5 or newer. No `npm install`: it uses only Node built-ins (`node:http`,
`node:sqlite`, `node:crypto`).

```
node Server/server.js
```

Then open one of the two views:

- **Teacher view**, http://127.0.0.1:8787/teacher — create an organization, invite teachers and students,
  build a lesson from pasted source text, review and publish it, start and control a live class, answer
  shared questions, and read insights per lesson.
- **Teacher dashboard**, http://127.0.0.1:8787/dashboard — analytics (active learners, completion, quiz results, 14-day
  activity, a row per published lesson), invitations (bulk create with labels, join links, status, revoke) and a file
  library: upload PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), CSV and text files, open any of them in a
  viewer, and build an unpublished lesson draft from a file that has readable text.
  Its layout follows the FoKalView / SagittaIQ admin workspace.
- **Lobby**, http://127.0.0.1:8787/lobby — the class schedule board (Open / Soon / Sign-ups), seat sign-ups, a form for
  teachers to schedule and open classes, and a guide desk with fixed help text (labelled automated, not a person).
- **Smart board and monitor** (inside a live class or a recording on the student page): the host picks a file from the
  library, puts it on the board and turns its pages for everyone. Each person also has **My monitor**: their own copy
  of the same file with their own page, zoom, a text view with adjustable size and high contrast, and read-aloud.
  "Follow the board" keeps the monitor in step with the host; turning a page yourself switches it off.
- **Student view**, http://127.0.0.1:8787/student — join with an invite, follow a live class, replay a
  recording at your own speed, study a published lesson at your own pace, take the practice quiz, ask
  private or shared questions. Progress is saved to the account.

### Page images (optional programs)

The smart board shows uploaded files as page images. That needs programs on the server machine:

| Program | Used for | Without it |
| --- | --- | --- |
| LibreOffice (`soffice`) | Word, PowerPoint, Excel, CSV and text files to PDF | Only PDFs get page images |
| Poppler (`pdftoppm`) | PDF to one image per page | No page images; the board shows a file's text |
| `cwebp` or ImageMagick | PNG to WebP | Pages are stored as PNG |

They are found on `PATH`, or set `CLAREZA_SOFFICE`, `CLAREZA_PDFTOPPM`, `CLAREZA_CWEBP`, `CLAREZA_CONVERT`. The start-up
line says what was found. LibreOffice opens files that teachers upload, so run the server as an unprivileged user,
ideally in a container. Pages are drawn at 144 dpi, at most 200 per file, one file at a time.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 8787 | Listen port |
| `HOST` | 127.0.0.1 | Listen address. Keep it on localhost behind a reverse proxy that terminates HTTPS |
| `CLAREZA_DB` | `Server/clareza.db` | SQLite file. Back this file up; it is all the state |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | unset | When both are set, lesson jobs call the OpenAI Responses API. Unset, jobs lay the supplied passages out as sections and say so |

First use: register with a username, a password of 12+ characters and an organization name
(`POST /v1/auth/register`). That account is the organization's owner. Create invites for teachers
and students; they register with the invite code, from the watch page or the API.

Run the tests with `node --test Server/test/*.test.js`.

To include the real-browser regression, set `CLAREZA_BROWSER` to an installed Chrome or Edge
executable, then run the same command. It launches a separate headless browser profile and drives
two tabs through DOM controls, actual HTTP requests and SSE. No npm dependencies are needed.
Without that variable the browser test explicitly reports **skipped**; the API tests still run.
The browser tests start several Chrome windows (and LibreOffice, for the smart board). Run them one file at a time with
`node --test --test-concurrency=1 Server/test/*.test.js`. On a two-core machine that passed seven runs out of eight; the
eighth failed once in the smart-board browser test and the failure was not captured or reproduced, so treat that test
as occasionally unreliable. Running all files in parallel there made a browser test time out in about one run in three.
Optional `CLAREZA_TEST_ARTIFACTS` names an existing directory for test profiles and screenshots.

Example (PowerShell):

```powershell
$env:CLAREZA_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --test Server/test/*.test.js
```

See [STAGE-1-VERIFICATION.md](STAGE-1-VERIFICATION.md) for the November 18 browser verification,
defects fixed, Windows pilot regressions and remaining limits. No dependencies were added.

## How it works

A class session is a small state record plus an ordered event log (`started`, `joined`, `play`,
`pause`, `goto`, `question`, `answer`, `left`, `ended`). Live viewers receive events over
Server-Sent Events. When the host ends the class the log is frozen and becomes the recording:
a client replays it against the pinned lesson version with its own clock, speed and seeking.
No video is stored.

## Rules enforced by the server

- Every lesson, session, question and job belongs to one organization. A caller who is not a member
  gets `404`, so nothing reveals that the resource exists.
- Roles are `owner`, `teacher`, `student`. Students can save only private `study` lessons.
  `published` requires `reviewed: true` from a teacher or owner.
- Identity and approval fields (`id`, `familyId`, `version`, `ownerId`, `approval`, `approvedBy`,
  `classType`) are assigned by the server. Values sent in a document are ignored.
- Published versions are immutable. A revision is a new row with the next version; revising from
  a stale parent returns `409`.
- A private study lesson is visible only to its owner, including from organization owners.
- Student study-party invite codes do not grant teachers or owners access to another learner's
  private study lesson, even if they previously participated as a student. Student-to-student
  invitations retain their existing behavior.
- The schedule board shows seat counts to every member and names of those signed up only to the class host
  and the organization owner. Only the host can open a scheduled class. Ended, cancelled and stale slots
  (not opened within two hours of their start) leave the board.
- Teaching files are visible to the organization's teachers and owner only; students get `403`. A lesson draft built
  from a file is unpublished until a teacher reviews and publishes it.
- Analytics are counts: no usernames, no private study lessons, no private questions, no notes. In a very small
  class a count can still point at one person, so treat the dashboard as staff-only.
- Uploads are parsed with built-in readers (`extract.js`, `pdf.js`): Office files are unzipped with size limits,
  encrypted or oversized archives are refused, and nothing in a file is executed. Word, PowerPoint and Excel files
  are shown as their content (headings, paragraphs, tables, slide text, cell values), not as a pixel copy: fonts,
  pictures, charts and layout are not reproduced. A PDF is shown by the browser's own viewer from the original
  bytes, in a frame the page's security policy limits to `blob:` URLs.
- PDF text is read for lessons on a best-effort basis. Scans, protected PDFs and fonts without a Unicode map give
  no text; the file is still stored and viewable, is marked unreadable, and cannot start a lesson.
- Not supported: the older binary Office formats (.doc, .xls, .ppt) and Apple Pages, Numbers and Keynote files.
  Uploading one returns a message saying what to export instead.
- A student can read a file's pages and text only if a teacher put that file on the board of a class the student can
  enter (an organization class, or an invite-only class they joined). The rest of the library, downloads of the
  original and the dashboard viewer stay staff-only. Board changes are part of the recording, so the same files stay
  readable to people who can watch it. Deleting a file removes its pages and clears it from any board.
- Only the host controls a session. An ended session cannot be changed.
- A question is private unless its author sets `shared: true`. Private questions are never
  broadcast, never in a recording and never in insights.
- Insights contain counts, per-question miss rates and shared questions. They never contain notes
  or private questions.
- Passwords: scrypt with a per-user salt, constant-time comparison. Session tokens and invite and
  join codes are stored as SHA-256 hashes. Login, registration, invite and join attempts are rate limited.
- Requests carrying a foreign `Origin` are refused for anything but `GET`; no CORS headers are sent.

### Friends, parties and the hall (`social.js`)

- **Friends** exist only between people who share an organization, and both must agree. Asking for someone who does not exist, is in no shared organization, or is blocked gives the same answer. Only friends see where you are.
- **Block** removes the friendship, hides each person from the other in the hall, and takes the non-leader out of a shared party. **Report** stores a reason that only the organization's teachers and owner can read.
- **The hall** has numbered instances per organization (24 people each by default). A party arrives in the instance most of it is in; a friend can be followed into theirs if there is room. A person counts as in the hall while their client checked in within the last 90 seconds.
- **Who hears whom**: on the open floor everyone hears everyone, unless the owner turns open talk off, in which case only friends and party members do. Sitting at a seating group (`lounge-left`, `lounge-right`, four seats each) puts a person in its private circle: people in the same circle hear each other and nobody else hears them or is heard by them. The hall state gives `hear: clear | none` for each person; this is the rule a voice service must follow. No voice service exists yet.
- **A class is never interrupted.** Inviting someone in class to a party, or gathering the party, does not move them: the answer names who is in class. `POST /v1/friends/:id/join` takes you into a friend's hall instance, or into their class if the class's own rules let you in (an invite-only class still needs its code).

### Ranks, strikes and suspensions (`moderation.js`)

- Ranks, highest first: **owner**, **enforcer** (the Observer & Enforcer), **teacher**, **student**. Only the owner makes someone an enforcer (`POST /v1/orgs/:org/members/:id/role`, or an enforcer invite). Enforcers can do everything teachers can.
- A strike can go only to someone of a lower rank, with a reason the person can read (`GET /v1/orgs/:org/standing`).
- **Five strikes within 30 days suspend a person in that organization for two hours.** They are taken out of the hall and out of any class, and cannot enter either until it ends. A suspension starts a fresh count.
- Whoever gave a strike, an enforcer or the owner can take it back; an enforcer or the owner can end a suspension early. Staff see suspensions, recent strikes and reports at `GET /v1/orgs/:org/moderation`.
- **Automated monitor:** an outside AI service can give strikes to students only, by calling `POST /v1/orgs/:org/monitor/strike` with the header `x-clareza-monitor-key` set to `CLAREZA_MONITOR_KEY`. Without that variable the route does not exist. No monitor is connected yet.
- **Observers:** the owner and enforcers can enter a hall instance as an observer (`observe: true`). An observer hears everyone there, seated circles included, and everyone in that instance is told one is present; blocking does not hide an observer. They can also look in on any class, including invite-only ones, and the class record marks them as an observer.

### Class instances

`POST /v1/orgs/:org/lessons/:id/attend` with `mode`:
- `alone`: a private copy of the lesson, at the student's own pace. Friends cannot walk in.
- `party`: one copy for the student's party; only party members can enter. The party's running classes are listed in `GET /v1/party`.
- `open`: a shared copy with the general audience, up to 30 people, which runs on its own (only staff can pause it). A new copy opens when every running one is full. `GET /v1/orgs/:org/lessons/:id/running` shows them.

A student's copy closes when its last person leaves. A teacher's own class is unchanged.

### Natural voice (read aloud and narration)

`Tools/tts/kokoro_server.py` turns text into speech with the free Kokoro voices (Apache 2.0). `Tools/tts/Install-Voice.ps1` installs it on a Windows computer; on a Linux server, `pip install kokoro-onnx soundfile` and the two model files from the kokoro-onnx releases on GitHub. The desktop launcher starts it by itself when it is installed. For the hosted site, run it beside this server and set `CLAREZA_TTS_URL=http://127.0.0.1:47832/v1`, `CLAREZA_TTS_KEY` (the same key for both), `CLAREZA_TTS_MODEL=kokoro` and `CLAREZA_TTS_VOICE=am_michael`. Signed-in people can then `POST /v1/speech {text}` and get a WAV back (120 a person per hour, cached), and the student page's Read aloud uses it. Without it, Read aloud uses the browser's own voice. On a two-core machine a sentence takes about four seconds to make.

### Voice

Voice is placed in the room. Everyone in the hall has a position (`POST /v1/orgs/:org/hall/move`, metres on the floor, matching the Unity hall). On the open floor a voice carries 18 m; past that the server will not connect two people. The lobby page plays each voice from the speaker's position (HRTF panning, so left and right are heard through headphones), quieter with distance, softer when the speaker faces away, fading out over the last 4 m before earshot, with a light stone-hall echo. Sitting at a lounge moves you to a seat around its table. Observers hear at a steady level wherever they stand.

Browsers send audio straight to each other (WebRTC). The server passes only the messages that set up a connection (`POST /v1/orgs/:org/hall/signal`, `GET /v1/orgs/:org/hall/signals`), and only while at least one of the two may hear the other. Each person in the hall state carries `hear` (whether you hear them) and `heardBy` (whether they hear you); the lobby page sends its microphone only where `heardBy` is `clear`. `GET /v1/voice/config` gives the browsers' connection servers, set with `CLAREZA_ICE_SERVERS` (JSON). The default is one public STUN server, which is enough on most home networks; strict networks, which many schools run, also need a TURN relay, which costs money to run.

## Routes

All bodies are JSON. All routes except register, login, `/health` and the two pages need
`Authorization: Bearer <token>`.

| Method and path | Purpose |
| --- | --- |
| `POST /v1/auth/register` | `{username, password, orgName}` creates an owner and organization; `{username, password, invite}` joins one |
| `POST /v1/auth/login`, `POST /v1/auth/logout`, `GET /v1/me` | Session token (8 hours) and memberships |
| `POST /v1/orgs` | Create another organization |
| `GET /v1/orgs/:org/members` | Members and roles |
| `POST /v1/orgs/:org/invites` | `{role, hours?, label?}` returns a single-use code, shown once |
| `POST /v1/invites/accept` | `{code}` for a signed-in user |
| `GET /v1/orgs/:org/lessons` | Latest published version per family plus your own newer work; `?all=1` for every visible version |
| `POST /v1/orgs/:org/lessons` | `{scope: study|draft|published, reviewed?, parentId?, document}` |
| `GET /v1/lessons/:id`, `GET /v1/lessons/:id/history` | A lesson; the versions of its family you may see |
| `GET /v1/orgs/:org/families/:family/build` | Build log: how the lesson was made, step by step |
| `PUT /v1/lessons/:id/progress`, `GET` same | `{section, quizIndex, score, clock, completed}` per learner |
| `POST /v1/lessons/:id/attempts` | `{question, selected}`; the server marks it. First attempt counts |
| `POST /v1/orgs/:org/sessions` | `{lessonId, visibility: org|invite, title?}`. `invite` returns a `joinCode` |
| `GET /v1/orgs/:org/sessions?state=live|ended` | Sessions you may see |
| `GET /v1/orgs/:org/invites` | Teacher: invites they created; owner: all. Status `pending`, `used`, `revoked`, `expired`. Never returns codes |
| `POST /v1/invites/:id/revoke` | Creator or owner, before the invite is used |
| `GET /v1/orgs/:org/analytics?tz=` | Teacher or owner: totals, 14 days of activity (`tz` = viewer's UTC offset in minutes), one row per published lesson |
| `GET /v1/orgs/:org/files`, `POST` same | Teacher or owner. Upload `{name, data}` with `data` base64, up to 15 MB; 500 MB per organization |
| `POST /v1/sessions/:id/control` with `{action: "board", fileId, page}` | Host: put a file on the board, turn its page, or clear it with `fileId: null`. Sends a `board` event |
| `GET /v1/files/:id/pages`, `GET /v1/files/:id/pages/:n`, `GET /v1/files/:id/pages/:n/text`, `GET /v1/files/:id/text` | Page list, one page image (WebP or PNG), that page's text, the whole text. Staff, and anyone in a class where the file was put on the board |
| `GET /v1/files/:id/view` | What the viewer draws: Word blocks, slides with speaker notes, sheets (first 500 rows, 50 columns), or page count for a PDF |
| `GET /v1/files/:id`, `GET /v1/files/:id/download`, `POST /v1/files/:id/delete` | Metadata with a text preview; the original bytes; delete by uploader or owner |
| `POST /v1/files/:id/lesson` | `{topic?, level, minutes, language?}` queues a lesson job from the file's text; poll `GET /v1/jobs/:id` |
| `GET /v1/orgs/:org/schedule` | The board: upcoming and live classes with `status` (`open`, `soon`, `sign-ups`), `seatsLeft`, `signedUp` |
| `POST /v1/orgs/:org/schedule` | Teacher or owner: `{lessonId, room, startsAt (ms), capacity?, title?}`; published lessons only |
| `POST /v1/schedule/:id/signup`, `POST /v1/schedule/:id/withdraw` | Hold or release a seat |
| `GET /v1/schedule/:id/signups` | Host or owner: who signed up |
| `POST /v1/schedule/:id/open` | Host: starts the live class for this slot and returns `{slot, session}` |
| `POST /v1/schedule/:id/cancel` | Host or owner, before the class is opened |
| `POST /v1/sessions/:id/join` (`{code}` for invite-only), `POST /v1/sessions/:id/leave` | Presence |
| `POST /v1/sessions/:id/control` | Host: `{action: play|pause|goto|end, section?}` |
| `GET /v1/sessions/:id/events` | Server-Sent Events: `snapshot`, then events; send `Last-Event-ID` to resume |
| `GET /v1/sessions/:id/recording` | `{session, lesson, events}` |
| `POST /v1/sessions/:id/questions`, `GET` same | `{text, section?, shared}`; list returns shared ones and your own |
| `POST /v1/questions/:id/answer` | Host or teacher answers a shared question |
| `GET /v1/orgs/:org/insights?lesson=` | Teacher view |
| `POST /v1/orgs/:org/jobs`, `GET /v1/jobs/:id` | `{kind: "lesson", topic, level, minutes, language?, sources[]}` then poll |

## Validation

Tested on 2026-11-18 with Node v22.23.5 on Linux, `node --test`, 8 tests, all passing, each on
its own temporary database and a real HTTP server:

- Registration, invites (single use, expiry, role limits), login, logout, token expiry, login rate limit.
- Students cannot draft or publish, including with forged fields; server-assigned identity and approval.
- Private study lessons hidden from other students, teachers and the owner across get, list, history and build log.
- Versioning: v1 to v2 to v3, stale-parent conflict, latest-per-family listing.
- A second organization gets `404` on every resource type and cannot start a session on a foreign lesson.
- Sessions: host-only control, gap-free ordered events, heartbeat, resume from `Last-Event-ID`,
  recording equal to the live sequence, frozen after end, pinned lesson version.
- Invite-only sessions invisible without the code, to the owner as well.
- Private questions absent from the stream, the recording and insights.
- Progress per learner, server-marked attempts, insight counts.
- Jobs: validation, queue to ready, rejection of output citing a missing source, per-organization daily limit.
- Sign-in and data survive a server restart. Foreign `Origin` and non-JSON bodies are refused.

Each of five deliberately broken rules (host check, lesson privacy, membership check, private
question broadcast, resume) made a test fail, so the tests do detect those faults.

Schedule and lobby, tested on 2026-12-13 with Node v22.23.5 on Linux and headless Chrome: 2 API tests
(roles, statuses over time, capacity, idempotent sign-up, withdrawal, host-only opening, cancelling,
cross-organization `404`s) and 1 real-browser test (`Server/test/lobby.browser.test.js`: a student signs
up, a teacher schedules through the form and opens the class, a live session exists, no page errors).
 Not verified: the lobby on a phone, with a screen reader, or under load.

Dashboard, tested on 2026-12-13: 4 API tests (text extraction from real .pptx and .docx archives built in the test,
a refused decompression bomb, upload limits, staff-only access, cross-organization `404`s, invite labels, listing
and revoking, analytics totals and day buckets, no leaked names or private content) and 1 real-browser test
(`Server/test/dashboard.browser.test.js`). Not verified: real teachers' files (complex decks may read poorly),
the dashboard on a phone or with a screen reader, and analytics at scale.

File viewer, tested on 2026-12-13: 4 more API tests in `Server/test/files.test.js` using PDFs, workbooks and Office
files built in the test, and viewer steps in the browser test (text, PDF in a frame, workbook tabs, no security
policy violations). Checked by hand against files made by other software: ReportLab, LibreOffice and Chrome PDFs
(text matched `pdftotext`), python-docx, python-pptx and LibreOffice-saved workbooks. Not verified: files saved by
Microsoft Office itself, right-to-left or East Asian text, very large PDFs, and PDF viewing in Safari or Firefox.

Smart board, tested on 2026-12-13: 3 API tests in `Server/test/board.test.js` (host-only control, page validation,
access limited to classes where the file was shown, snapshot for late joiners, events, recording, deletion, failed and
pending conversion, and a real LibreOffice + Poppler + WebP conversion when those programs are installed) and 1
real-browser test with a host and a student (`Server/test/board.browser.test.js`). Not verified: read-aloud (it uses
the browser's own speech and was not listened to), a screen reader, a phone, a class of more than two people, large
decks, and Microsoft Office's own files through LibreOffice. Nothing here runs in a headset yet.

Not verified in that original API-only run (see the Stage 1 report for subsequent browser checks):

- The teacher and student pages in a real browser. Their scripts were syntax-checked, every element
  id they use exists, and both pages are served; nobody has clicked through them yet.
- The OpenAI generator against the real API. No key was used and no paid call was made.
- HTTPS, a reverse proxy, load, many concurrent streams, or more than one server process.
  Rate limits and stream fan-out live in one process's memory.
- Any Unity integration.
- `node:sqlite` prints an "experimental" warning on Node 22. It is stable in later Node releases;
  check before upgrading.

## Not done

- Voice in the Unity app and in classes. Voice works on the lobby web page in the hall only; the Unity hall is not connected to this service yet.
- A TURN relay for voice on strict networks.
- The automated monitor itself: the strike route for it exists, but no AI service listens or judges yet.
- Moderation tools beyond block and report: no mute, no removal from the hall, no report review screen.

- The Unity client still calls the local service. Pointing it here is the next stage
  (an API client class, organization picker, join and replay screens).
- Speech. The local pilot uses Windows speech; this server has no narration audio.
- AI tutor on the server, password reset, account deletion, admin removal of members, backups.
- A data policy for learners. Required before real students use a hosted copy.
