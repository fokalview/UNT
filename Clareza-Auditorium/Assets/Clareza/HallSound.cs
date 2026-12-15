using UnityEngine;

namespace Clareza
{
    // How a sound at a place in the hall reaches the visitor. The numbers come from the hall's acoustic model
    // (Docs/SOUND-DESIGN.md):
    //   - levels are set so that a normal voice, 60 dB at 1 m, plays at -20 dBFS (0.1 RMS) at 1 m;
    //   - direct sound falls 6 dB for each doubling of distance (a wide source like the waterfall falls 3 dB until
    //     its width / pi, then 6 dB);
    //   - the hall is treated to a 2.0 s reverberation time, so every source also fills the room with its echo at a
    //     level that does not depend on where you stand;
    //   - a pier in the way bends sound around it: about 10 dB quieter and duller above 1.6 kHz; a wall or a floor slab
    //     leaves only what finds a way round: about 25 dB quieter and dull above 700 Hz.
    // Unity does not place sound that a script makes, so the hall's sources ask this instead.
    public static class HallSound
    {
        public const float ReverbTime = 2.0f;         // seconds, at 500 Hz to 1 kHz
        public const float EchoAtOneMetre = -17f;     // a source's reverberant level relative to its direct sound at 1 m, dB

        public static Transform Ear { get { return VisualQuality.Target != null ? VisualQuality.Target.transform : Camera.main != null ? Camera.main.transform : null; } }

        public struct Path { public float left, right, distanceGain, blockedDb, cutoff; public int walls; public float open { get { return Mathf.Pow(10f, -blockedDb / 20f); } } }

        // reference: the distance (m) at which the source has its stated level. lineTo: for a wide source, the distance
        // up to which it behaves like a line (0 for an ordinary source).
        public static Path From(Vector3 source, float reference = 1f, float lineTo = 0f)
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
            f.dryLevel = 0f; f.room = 0f; f.roomHF = -500f; f.roomLF = 0f;
            f.decayTime = ReverbTime; f.decayHFRatio = .7f;      // treble dies away faster, as air and people absorb it
            f.reflectionsDelay = .018f; f.reverbDelay = .03f;     // first reflections from the floor and the near piers
            f.diffusion = 100f; f.density = 100f; f.hfReference = 5000f; f.lfReference = 250f;
        }
        public static void Echo(AudioReverbFilter f, Path p)
        {
            float direct = Mathf.Max(1e-4f, (Mathf.Abs(p.left) + Mathf.Abs(p.right)) * .7071f);
            float db = EchoAtOneMetre - 20f * Mathf.Log10(direct);
            f.reverbLevel = Mathf.Clamp(db * 100f, -10000f, 2000f); f.reflectionsLevel = Mathf.Clamp((db - 6f) * 100f, -10000f, 1000f);
        }
    }
}
