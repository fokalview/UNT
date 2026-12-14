using UnityEngine;

namespace Clareza
{
    // A group of people talking somewhere in the hall, too far away to make out words. It is a sound source at a place
    // in the room, so it gets quieter with distance and comes from its direction as the visitor turns. Made as it plays.
    [RequireComponent(typeof(AudioSource))]
    public class HallMurmur : MonoBehaviour
    {
        public float loudness = 1f;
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
            src.clip = ones; src.loop = true; src.spatialBlend = 1f; src.rolloffMode = AudioRolloffMode.Logarithmic; src.minDistance = 3f; src.maxDistance = 45f; src.dopplerLevel = 0f; src.volume = 1f;
            var m = g.AddComponent<HallMurmur>(); m.random = new System.Random(seed); m.loudness = loudness;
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

        void OnAudioFilterRead(float[] data, int channels)
        {
            if (!HallAmbience.On) { for (int n = 0; n < data.Length; n++) data[n] = 0f; return; }
            float muffle = 1f - Mathf.Exp(-2f * Mathf.PI * 650f / rate), glide = 1f - Mathf.Exp(-1f / (rate * .045f));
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
                float v = lo2 * loudness;
                for (int c = 0; c < channels; c++) data[n + c] *= v;
            }
        }
    }
}
