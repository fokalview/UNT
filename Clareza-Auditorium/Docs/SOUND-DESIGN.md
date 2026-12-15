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

## The choice: a treated hall at 2.0 s
Real halls like this hide absorption in the coffers of the vault and in the plaster. The hall is designed as if they
did: **2.0 s at 500 Hz to 1 kHz**, 2.5 s in the bass and 1.3 s in the treble, which keeps the sense of a large stone
room while voices stay clear. (It would need about 820 m² of added absorption in a real building.)

- Critical distance (where a talker's direct voice equals the room's echo): **6.3 m**. Inside it a voice is clear;
  beyond it, the room's echo carries more of it than the voice itself.
- First reflections arrive in the first 50 ms (floor and nearby piers); the reverberant tail starts after 20 ms.

## Levels
Calibration: a normal voice, **60 dB at 1 m, plays at -20 dBFS (0.1 RMS)**. Everything else follows from that.

| Sound | Level | In the program |
|---|---|---|
| Room tone (air handling, distant activity) | 42 dB(A), a calm grand hall (NC-35 to NC-40) | pink noise, 0.0126 RMS |
| A talker in the lounge groups | 60 dB at 1 m | 0.1 RMS at 1 m |
| The guide across the desk | 63 dB at 1 m | 0.14 RMS at 1 m |
| The waterfall | 56 dB at 1 m | 0.063 RMS at 1 m |
| Each source's echo | 17 dB under its direct sound at 1 m, the same everywhere | reverb level set each frame |

- Direct sound falls 6 dB for each doubling of distance. The waterfall is 9 m wide, so it falls 3 dB per doubling out
  to 2.9 m, then 6 dB.
- **Why the waterfall is gentle.** At a natural 66 dB its echo would fill the whole hall at 52 dB, 10 dB above the room
  tone, and a voice two metres away would stand only 2 dB above everything else. At 56 dB its echo sits at the room
  tone (42 dB), it is a clear rush beside the basin (53 dB at 2 m), and a voice two metres away stays 9 to 10 dB clear.
- **Voice chat.** A voice is 18 dB above the room tone at 1 m, 12 dB at 2 m, 7 dB at 4 m and 3 dB at 10 m. It can be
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
- Many people talking at once raise the hall's level (eight talkers' echo alone is about 52 dB) and make people speak
  up. That is not simulated.
