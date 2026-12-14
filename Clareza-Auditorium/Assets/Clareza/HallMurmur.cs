using UnityEngine;

namespace Clareza
{
    // A group of people talking somewhere in the hall, too far away to make out words. It sits at a place in the room:
    // it gets quieter with distance, comes from its direction as the visitor turns, is a little duller from behind,
    // and has the stone hall's echo. Unity does not place sound that a script makes, so this script places it itself.
    [RequireComponent(typeof(AudioSource))]
    public class HallMurmur : MonoBehaviour
    {
        public float loudness = 1f;                 // loudness within a few metres, before distance
        const float Near = 3f, Level = .05f;        // within Near metres the group is at full loudness; Level is that loudness (RMS)
        volatile float wantL, wantR; float gainL, gainR, power = 1e-4f;
        const int Voices = 3;
        float rate = 48000f; System.Random random;
        float lo1, lo2;
        readonly float[] b0 = new float[Voices], a1 = new float[Voices], a2 = new float[Voices];
        readonly float[] x1 = new float[Voices], x2 = new float[Voices], y1 = new float[Voices], y2 = new float[Voices];
        readonly float[] level = new float[Voices], target = new float[Voices]; readonly int[] hold = new int[Voices];

        // Creates a murmuring group at a place in the hall.
        public static HallMurmur At(Vector3 place, int seed, float loudness)
        {
            var g = new GameObject("Murmur"); g.transform.position = place;
            var src = g.AddComponent<AudioSource>();
            // The source plays a steady signal of ones; the generator below multiplies its voices into it, and Unity then
            // places the result in the room (distance, direction, the hall's echo).
            var ones = AudioClip.Create("steady", 4800, 1, AudioSettings.outputSampleRate, false); var d = new float[4800]; for (int i = 0; i < d.Length; i++) d[i] = 1f; ones.SetData(d, 0);
            src.clip = ones; src.loop = true; src.spatialBlend = 0f; src.volume = 1f;
            var m = g.AddComponent<HallMurmur>(); m.random = new System.Random(seed); m.loudness = loudness;
            var echo = g.AddComponent<AudioReverbFilter>(); echo.reverbPreset = AudioReverbPreset.Auditorium; // after the voices, so they carry the echo
            src.Play(); return m;
        }

        void Awake()
        {
            rate = AudioSettings.outputSampleRate; if (random == null) random = new System.Random(GetInstanceID());
            for (int i = 0; i < Voices; i++)
            {
                float f = 230f + 95f * i, q = 3.5f, w = 2f * Mathf.PI * f / rate, alpha = Mathf.Sin(w) / (2f * q), a0 = 1f + alpha;
                b0[i] = alpha / a0; a1[i] = -2f * Mathf.Cos(w) / a0; a2[i] = (1f - alpha) / a0;
            }
        }

        // Where the group is from the listener: equal-power left/right, softer with distance, a little duller behind.
        void Update()
        {
            var ear = VisualQuality.Target != null ? VisualQuality.Target.transform : Camera.main != null ? Camera.main.transform : null; if (ear == null) return;
            var to = transform.position - ear.position; to.y = 0; float d = Mathf.Max(.1f, to.magnitude);
            var fwd = ear.forward; fwd.y = 0; fwd.Normalize(); var right = new Vector3(fwd.z, 0, -fwd.x);
            float side = Vector3.Dot(to / d, right), front = Vector3.Dot(to / d, fwd);
            float near = Mathf.Min(1f, Near / d), behind = front < 0 ? 1f + .25f * front : 1f, a = (side + 1f) * Mathf.PI / 4f;
            wantL = Mathf.Cos(a) * near * behind; wantR = Mathf.Sin(a) * near * behind;
        }

        void OnAudioFilterRead(float[] data, int channels)
        {
            if (!HallAmbience.On) { for (int n = 0; n < data.Length; n++) data[n] = 0f; return; }
            float muffle = 1f - Mathf.Exp(-2f * Mathf.PI * 650f / rate), glide = 1f - Mathf.Exp(-1f / (rate * .045f)), ease = 1f - Mathf.Exp(-1f / (rate * .08f)), slow = 1f - Mathf.Exp(-1f / (rate * 2f));
            float tl = wantL, tr = wantR;
            for (int n = 0; n < data.Length; n += channels)
            {
                float sum = 0f;
                for (int i = 0; i < Voices; i++)
                {
                    if (--hold[i] <= 0) { target[i] = random.NextDouble() < .3 ? 0f : (float)random.NextDouble(); hold[i] = (int)(rate * (.11 + random.NextDouble() * .26)); }
                    level[i] += (target[i] - level[i]) * glide;
                    float x = (float)(random.NextDouble() * 2.0 - 1.0), y = b0[i] * (x - x2[i]) - a1[i] * y1[i] - a2[i] * y2[i];
                    x2[i] = x1[i]; x1[i] = x; y2[i] = y1[i]; y1[i] = y; sum += y * level[i];
                }
                lo1 += (sum - lo1) * muffle; lo2 += (lo1 - lo2) * muffle;
                power += (lo2 * lo2 - power) * slow;                       // keeps the group at a steady loudness whatever the filters do
                float v = lo2 * Level * loudness / Mathf.Sqrt(Mathf.Max(power, 1e-8f));
                gainL += (tl - gainL) * ease; gainR += (tr - gainR) * ease;
                if (channels == 1) data[n] = v * (gainL + gainR) * .5f;
                else { data[n] = v * gainL; data[n + 1] = v * gainR; for (int c = 2; c < channels; c++) data[n + c] = 0f; }
            }
        }
    }
}
