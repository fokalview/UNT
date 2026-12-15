using UnityEngine;

namespace Clareza
{
    // How a sound at a place in the hall reaches the visitor. The numbers come from the hall's acoustic model
    // (Docs/SOUND-DESIGN.md):
    //   - levels are set so that a normal voice, 60 dB at 1 m, plays at -20 dBFS (0.1 RMS) at 1 m;
    //   - direct sound falls 6 dB for each doubling of distance (a wide source like the waterfall falls 3 dB until
    //     its width / pi, then 6 dB);
    //   - the hall is treated (art panels and banners, acoustic plaster overhead, bass absorbers under the galleries)
    //     to 1.3 s at mid frequencies, so every source fills the room with an echo that does not depend on where you
    //     stand, except under the galleries (3 dB lower) and inside a lounge's white line (8 dB lower: an acoustic canopy
    //     overhead, a thick rug, banners beside it);
    //   - seated in a lounge, voices from beyond its line are 4 dB quieter and duller above 3.5 kHz (the sofa backs and
    //     the canopy screen them);
    //   - in a private meeting, nobody outside the lounge is heard at all, and the hall itself (water, room tone) is a
    //     distant hush, 16 dB down and dull;
    //   - a pier in the way bends sound around it: about 10 dB quieter and duller above 1.6 kHz; a wall or a floor slab
    //     leaves only what finds a way round: about 25 dB quieter and dull above 700 Hz.
    // Unity does not place sound that a script makes, so the hall's sources ask this instead.
    public static class HallSound
    {
        public const float ReverbTime = 1.3f;         // seconds, at 500 Hz to 1 kHz (2.7 s at 125 Hz, 1.1 s at 4 kHz)
        public const float EchoAtOneMetre = -19.5f;     // a source's reverberant level relative to its direct sound at 1 m, dB
        public const float GalleryEcho = -3f, LoungeEcho = -8f, LoungeScreen = -4f, MeetingHush = -16f;
        public static readonly Vector3[] Lounges = { new Vector3(-6.2f, 0f, -7.5f), new Vector3(6.2f, 0f, -7.5f) };
        public static readonly string[] LoungeNames = { "lounge-left", "lounge-right" };
        public const float Ring = 3.1f;
        public static int Meeting = -1; // the lounge whose private meeting the visitor is in, or -1
        public static int LoungeAt(Vector3 p)
        {
            if (p.y > 3f) return -1;
            for (int i = 0; i < Lounges.Length; i++) if (new Vector2(p.x - Lounges[i].x, p.z - Lounges[i].z).magnitude <= Ring) return i;
            return -1;
        }
        static float Db(float db) { return Mathf.Pow(10f, db / 20f); }

        public static Transform Ear { get { return VisualQuality.Target != null ? VisualQuality.Target.transform : Camera.main != null ? Camera.main.transform : null; } }

        public struct Path { public float left, right, distanceGain, blockedDb, cutoff, hushDb; public int walls; public bool screened, shut; public float open { get { return Mathf.Pow(10f, -blockedDb / 20f); } } }

        // reference: the distance (m) at which the source has its stated level. lineTo: for a wide source, the distance
        // up to which it behaves like a line (0 for an ordinary source).
        // voice: a person talking (cut off entirely by a private meeting); otherwise a sound of the hall itself.
        public static Path From(Vector3 source, float reference = 1f, float lineTo = 0f, bool voice = true)
        {
            var p = new Path { distanceGain = 1f, cutoff = 12000f }; var ear = Ear; if (ear == null) return p;
            var to = source - ear.position; float dist = to.magnitude; to.y = 0; float d = Mathf.Max(.1f, to.magnitude), r = Mathf.Max(reference, dist);
            p.distanceGain = lineTo > reference
                ? (r <= lineTo ? Mathf.Sqrt(reference / r) : Mathf.Sqrt(reference / lineTo) * lineTo / r)
                : reference / r;
            var fwd = ear.forward; fwd.y = 0; fwd.Normalize(); var right = new Vector3(fwd.z, 0, -fwd.x);
            float side = Vector3.Dot(to / d, right), front = Vector3.Dot(to / d, fwd);
            float behind = front < 0 ? 1f + .2f * front : 1f;   // up to 2 dB softer from straight behind (the head and ears shade it)
            Block(ear.position, source, dist, ref p);
            float g = p.distanceGain * behind * Mathf.Pow(10f, -p.blockedDb / 20f), a = (side + 1f) * Mathf.PI / 4f;
            int here = LoungeAt(ear.position), there = LoungeAt(source);
            if (Meeting >= 0 && here == Meeting && there != Meeting)
            {
                if (voice) { p.shut = true; g = 0f; }
                else { p.hushDb = -MeetingHush; g *= Db(MeetingHush); p.cutoff = Mathf.Min(p.cutoff, 900f); }
            }
            else if (here >= 0 && there != here) { p.screened = true; g *= Db(LoungeScreen); p.cutoff = Mathf.Min(p.cutoff, 3500f); }
            p.left = Mathf.Cos(a) * g; p.right = Mathf.Sin(a) * g;
            return p;
        }

        // What stands between two points: piers and other narrow solids bend sound round them; walls and slabs nearly stop it.
        static void Block(Vector3 from, Vector3 to, float dist, ref Path p)
        {
            p.blockedDb = 0f; p.walls = 0; if (dist < .3f) return;
            foreach (var h in Physics.RaycastAll(from, (to - from) / dist, dist - .25f, ~0, QueryTriggerInteraction.Ignore))
            {
                if (h.distance <= .25f) continue;
                var b = h.collider.bounds; bool narrow = Mathf.Min(b.size.x, b.size.z) < 2f && b.size.y > 2.5f;
                p.blockedDb += narrow ? 10f : 25f; p.cutoff = Mathf.Min(p.cutoff, narrow ? 1600f : 700f); p.walls++;
            }
            p.blockedDb = Mathf.Min(p.blockedDb, 40f);
        }
        public static int Walls(Vector3 from, Vector3 to, float dist) { var p = new Path(); Block(from, to, dist, ref p); return p.walls; }
        public static float Cutoff(float open) { return Mathf.Lerp(700f, 12000f, open); } // kept for older callers

        // Sets a source's echo so the room's reverberation stays at the same level wherever the listener stands, while
        // the direct sound falls with distance and walls. The source's own output (direct sound) feeds the filter, so the
        // echo level is set relative to it.
        public static void Configure(AudioReverbFilter f)
        {
            f.reverbPreset = AudioReverbPreset.User;
            f.dryLevel = 0f; f.room = 0f; f.roomHF = -400f;
            f.decayTime = ReverbTime; f.decayHFRatio = .86f; f.roomLF = 300f; // the treble a little shorter, the bass longer (stone keeps it)
            f.reflectionsDelay = .018f; f.reverbDelay = .03f;     // first reflections from the floor and the near piers
            f.diffusion = 100f; f.density = 100f; f.hfReference = 5000f; f.lfReference = 250f;
        }
        // Where the room's echo is selectively damped: inside a lounge (canopy, rug, banners) and under the galleries
        // (a low treated ceiling close overhead). dB relative to the open hall.
        public static float EchoTrim()
        {
            var ear = Ear; if (ear == null) return 0f; var e = ear.position;
            if (LoungeAt(e) >= 0) return LoungeEcho;
            if (Mathf.Abs(e.x) > 10.3f && e.y < 5f) return GalleryEcho;
            return 0f;
        }
        public static bool InQuietZone() { return EchoTrim() < 0f; }
        // The room tone where the visitor is: 3 dB lower in a lounge, and a hush in a private meeting.
        public static float RoomTone() { var ear = Ear; return Meeting >= 0 ? Db(-10f) : ear != null && LoungeAt(ear.position) >= 0 ? Db(-3f) : 1f; }
        public static void Echo(AudioReverbFilter f, Path p)
        {
            float direct = Mathf.Max(1e-4f, (Mathf.Abs(p.left) + Mathf.Abs(p.right)) * .7071f);
            // The echo of a sound the lounge screens stays the room's; the echo of a hushed one is hushed with it.
            float db = EchoAtOneMetre + EchoTrim() - p.hushDb - 20f * Mathf.Log10(direct);
            f.reverbLevel = Mathf.Clamp(db * 100f, -10000f, 2000f); f.reflectionsLevel = Mathf.Clamp((db - 6f) * 100f, -10000f, 1000f);
        }
    }
}
