# Sound design of the entrance hall

The numbers in the hall's sound come from an acoustic model of the room. Run `python3 Tools/acoustics/hall.py` to see
the working; this page gives the results and the choices made from them.

## The room
- 32 m by 32 m, a 20 m wide nave rising to 14 m under the vault, 10 m high aisles with galleries at 5 m.
- Volume about 12,250 m³; about 4,300 m² of surface, nearly all marble, stone, plaster and glass.

## How it would sound if it were real stone throughout
Reverberation time (time for a sound to die away by 60 dB), Eyring's formula with air absorption, 24 people present:

| 125 Hz | 250 Hz | 500 Hz | 1 kHz | 2 kHz | 4 kHz |
|---|---|---|---|---|---|
| 11.7 s | 14.5 s | 11.2 s | 8.3 s | 6.4 s | 3.6 s |

About 10 s at mid frequencies: a cathedral. Speech two people apart would blur into the echo, which is the wrong room
for a place where people meet and talk.

## The treatment: art that absorbs sound, and what is hidden overhead
Worked out in `Tools/acoustics/final.py`. Reverberation time with 24 people present:

| | 125 Hz | 250 Hz | 500 Hz | 1 kHz | 2 kHz | 4 kHz |
|---|---|---|---|---|---|---|
| Bare stone | 11.7 s | 14.5 s | 11.2 s | 8.3 s | 6.4 s | 3.6 s |
| Art panels and banners only | 7.9 s | 7.6 s | 6.5 s | 5.4 s | 4.5 s | 3.0 s |
| **Fully treated** | **2.7 s** | **2.0 s** | **1.4 s** | **1.2 s** | **1.2 s** | **1.1 s** |

- **Art panels**: 100 mm fabric-wrapped absorbers on a 50 mm gap, printed with pieces made from Mikal Brown's
  photographs. Four on the entrance wall (3.2 × 2.2 m), two beside the fountain (2.4 × 3.2 m), two by the classrooms
  (2.4 × 1.6 m), six on the gallery walls between the windows (2.0 × 3.0 m). 
- **Banners**: four hung from the gallery edges over the lounges (2.0 × 2.2 m), absorbing on both faces.
  Together the art is 122 m² of absorbing face.
- **Overhead**: acoustic plaster on the whole vault and the gallery ceilings (it looks like plaster, only completely
  matte), and oak slats on black felt over deep mineral wool under the galleries, which takes care of the bass that
  stone keeps. All of it is built in the hall, not only in the numbers.
- **Lounges**: a felt canopy 4.3 m across hung on brass wires over each table, and a thick wool rug under it.
- **Selective damping**: inside a lounge's white line the room's echo is **8 dB** lower than in the open nave, voices
  from beyond the line are **4 dB** quieter and dull above 3.5 kHz (over the sofa backs, under the canopy edge), and the
  room tone is 3 dB lower. Under the galleries the echo is 3 dB lower.
- **Private meetings**: anyone seated in a lounge can start one. Then the people inside the line hear only each other:
  the server connects no one else's voice in either direction, and the free seats close until it ends. The hall
  itself (water, room tone) drops to a distant hush, 10 to 16 dB down. It ends when someone inside ends it or the last
  person stands up. Staff observing the hall can still hear it, and everyone is told when an observer is present.

Result: **1.3 s at mid frequencies**, a large stone room that no longer rings. Critical distance (a talker's voice
equal to the room's echo) is **7.8 m**; a voice's echo sits **19.5 dB** under its level at 1 m (27.5 dB in a lounge).

## Levels
Calibration: a normal voice, **60 dB at 1 m, plays at -20 dBFS (0.1 RMS)**. Everything else follows from that.

| Sound | Level | In the program |
|---|---|---|
| Room tone (air handling, distant activity) | 42 dB(A), a calm grand hall (NC-35 to NC-40) | pink noise, 0.0126 RMS |
| A talker in the lounge groups | 60 dB at 1 m | 0.1 RMS at 1 m |
| The guide across the desk | 63 dB at 1 m | 0.14 RMS at 1 m |
| The waterfall | 56 dB at 1 m | 0.063 RMS at 1 m |
| Each source's echo | 19.5 dB under its direct sound at 1 m (8 dB less in a lounge, 3 dB less under the galleries) | reverb level set each frame |

- Direct sound falls 6 dB for each doubling of distance. The waterfall is 9 m wide, so it falls 3 dB per doubling out
  to 2.9 m, then 6 dB.
- **Why the waterfall is gentle.** At a natural 66 dB its echo would fill the whole hall at 52 dB, 10 dB above the room
  tone, and a voice two metres away would stand only 2 dB above everything else. At 56 dB its echo sits at the room
  tone (42 dB), it is a clear rush beside the basin (53 dB at 2 m), and a voice two metres away stays 9 to 10 dB clear.
- **Voice chat.** A voice is 18 dB above the room tone at 1 m, 12 dB at 2 m, 7 dB at 4 m, 4 dB at 6 m and 1 dB at 10 m. It can be
  heard out to 18 m, where it is only just above the room; it fades out over the last 4 m.

## Things in the way
- **A pier** (1.2 m square) bends sound round it rather than stopping it. Estimated loss (Maekawa): 9 dB at 250 Hz,
  13 dB at 1 kHz, 18 dB at 4 kHz. Used: **10 dB quieter and dull above 1.6 kHz.**
- **A wall or a floor slab** stops nearly everything passing through it (300 mm stone, about 50 dB); what arrives comes
  round it, through openings and the open nave. Used: **25 dB quieter and dull above 700 Hz.**
- The room's echo is not blocked: behind a pier you still hear the hall.

## Not modelled
- Sound comes from left or right with a simple pan in Unity and true head-related filtering (HRTF) on the web page.
  Unity has no HRTF of its own; a spatial audio plugin (Steam Audio, free under Apache 2.0) would add it, along with
  reflections computed from the real geometry.
- Many people talking at once raise the hall's level (eight talkers' echo alone is about 50 dB) and make people speak
  up. That is not simulated.
