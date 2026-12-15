using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace Clareza
{
    // A source of speech at a place in the hall: a group of people chatting, or the guide at the desk.
    // The voices are recorded clips (Resources/HallVoices, made with the Kokoro voices, Apache 2.0). Each speaker places
    // its own sound (HallSound): direction, distance, and muffling through walls. The stone hall adds its echo.
    // If the clips are missing, a group falls back to a soft made-up murmur so the hall is never silent.
    [RequireComponent(typeof(AudioSource))]
    public class HallMurmur : MonoBehaviour
    {
        public float loudness = 1f;
        AudioReverbFilter echo;
        public bool guide;                 // the guide speaks a line when the visitor comes up to the desk
        // Levels: a talker in a group is 60 dB at 1 m (0.1 RMS); the guide speaks up across the desk, 63 dB.
        const float TalkerRms = .1f, ClipRms = .09f;
        public static bool Logging;
        public float LastLevel { get { return lastLevel; } }   // loudness this speaker sent out over the last half second
        public HallSound.Path LastPath { get { return path; } }

        static List<float[]> chat, guideLines; static int outRate;
        volatile float wantL, wantR, wantCut = 9000f; float gainL, gainR, cut = 9000f, lp1, lp2;
        float rate = 48000f; System.Random random; HallSound.Path path;
        // Playback: up to two clips at once (people overlap a little), with pauses between.
        readonly float[][] playing = new float[2][]; readonly int[] at = new int[2]; readonly int[] wait = new int[2];
        volatile int requestLine = -1; double power; int counted; float lastLevel;
        float spokeAt = -99f;
        // The fallback murmur.
        float m1, m2; readonly float[] fb = new float[9]; readonly float[] fy1 = new float[3], fy2 = new float[3], fx1 = new float[3], fx2 = new float[3], flev = new float[3], ftar = new float[3]; readonly int[] fhold = new int[3];

        public static HallMurmur At(Vector3 place, int seed, float loudness, bool guide = false)
        {
            var g = new GameObject(guide ? "Guide voice" : "Chatter"); g.transform.position = place;
            var src = g.AddComponent<AudioSource>();
            var ones = AudioClip.Create("steady", 4800, 1, AudioSettings.outputSampleRate, false); var d = new float[4800]; for (int i = 0; i < d.Length; i++) d[i] = 1f; ones.SetData(d, 0);
            src.clip = ones; src.loop = true; src.spatialBlend = 0f; src.volume = 1f;
            var m = g.AddComponent<HallMurmur>(); m.random = new System.Random(seed); m.loudness = loudness; m.guide = guide;
            m.echo = g.AddComponent<AudioReverbFilter>(); HallSound.Configure(m.echo);
            src.Play(); return m;
        }

        // Clips are read once, on the main thread, and resampled to the output rate.
        static void Load()
        {
            if (chat != null) return;
            outRate = AudioSettings.outputSampleRate; chat = new List<float[]>(); guideLines = new List<float[]>();
            foreach (var c in Resources.LoadAll<AudioClip>("HallVoices").OrderBy(c => c.name))
            {
                var raw = new float[c.samples * c.channels]; if (!c.GetData(raw, 0)) continue;
                float step = (float)c.frequency / outRate; int n = (int)(c.samples / step); var o = new float[n];
                for (int i = 0; i < n; i++) { float t = i * step; int j = (int)t * c.channels; float f = t - (int)t; float a = raw[j], b = j + c.channels < raw.Length ? raw[j + c.channels] : a; o[i] = a + (b - a) * f; }
                (c.name.StartsWith("guide") ? guideLines : chat).Add(o);
            }
            Debug.Log("HALL_VOICES chat=" + chat.Count + " guide=" + guideLines.Count);
        }

        void Awake()
        {
            rate = AudioSettings.outputSampleRate; if (random == null) random = new System.Random(GetInstanceID()); Load();
            for (int i = 0; i < 3; i++) { float f = 230f + 95f * i, q = 3.5f, w = 2f * Mathf.PI * f / rate, al = Mathf.Sin(w) / (2f * q), a0 = 1f + al; fb[i * 3] = al / a0; fb[i * 3 + 1] = -2f * Mathf.Cos(w) / a0; fb[i * 3 + 2] = (1f - al) / a0; }
            wait[0] = (int)(rate * random.NextDouble()); wait[1] = (int)(rate * (1 + random.NextDouble() * 3));
        }

        void Update()
        {
            path = HallSound.From(transform.position, 1f);
            wantL = path.left; wantR = path.right; wantCut = path.cutoff;
            if (echo != null) HallSound.Echo(echo, path);
            if (guide && guideLines.Count > 0) Greet();
        }

        // The guide greets a visitor who walks up to the front of the desk, at most once every 20 seconds.
        void Greet()
        {
            var ear = HallSound.Ear; if (ear == null) return;
            var flat = ear.position - transform.position; flat.y = 0;
            if (flat.magnitude < 5.5f && flat.z < 0 && Time.time - spokeAt > 20f) { spokeAt = Time.time; requestLine = random.Next(guideLines.Count); if (Logging) Debug.Log("HALL_GUIDE_SPOKE line=" + requestLine); }
        }
        public void Say(int line) { if (guideLines != null && guideLines.Count > 0) { spokeAt = Time.time; requestLine = line % guideLines.Count; } }

        void OnAudioFilterRead(float[] data, int channels)
        {
            float ease = 1f - Mathf.Exp(-1f / (rate * .08f)), tl = wantL, tr = wantR, tc = wantCut;
            bool on = HallAmbience.On; var lines = guide ? guideLines : chat;
            if (guide && requestLine >= 0 && lines != null && lines.Count > 0) { playing[0] = lines[requestLine]; at[0] = 0; requestLine = -1; }
            for (int n = 0; n < data.Length; n += channels)
            {
                float v = 0f;
                if (lines != null && lines.Count > 0)
                {
                    for (int k = 0; k < (guide ? 1 : 2); k++)
                    {
                        if (playing[k] == null) { if (guide) continue; if (--wait[k] <= 0) { playing[k] = lines[random.Next(lines.Count)]; at[k] = 0; } continue; }
                        v += playing[k][at[k]++] * (TalkerRms / ClipRms);
                        if (at[k] >= playing[k].Length) { playing[k] = null; wait[k] = (int)(rate * (.3 + random.NextDouble() * (k == 0 ? 1.4 : 4.5))); }
                    }
                }
                else if (!guide) v = Fallback() * 6f;
                v *= on ? loudness : 0f;
                // Muffling: two gentle low-pass stages whose brightness follows what is in the way.
                cut += (tc - cut) * ease; float k1 = 1f - Mathf.Exp(-2f * Mathf.PI * cut / rate);
                lp1 += (v - lp1) * k1; lp2 += (lp1 - lp2) * k1;
                gainL += (tl - gainL) * ease; gainR += (tr - gainR) * ease;
                float l = lp2 * gainL, r = lp2 * gainR;
                power += l * l + r * r; counted += 2; if (counted >= rate) { lastLevel = (float)System.Math.Sqrt(power / counted); power = 0; counted = 0; }
                if (channels == 1) data[n] = (l + r) * .5f;
                else { data[n] = l; data[n + 1] = r; for (int c = 2; c < channels; c++) data[n + c] = 0f; }
            }
        }

        float Fallback()
        {
            float glide = 1f - Mathf.Exp(-1f / (rate * .045f)), sum = 0f;
            for (int i = 0; i < 3; i++)
            {
                if (--fhold[i] <= 0) { ftar[i] = random.NextDouble() < .3 ? 0f : (float)random.NextDouble(); fhold[i] = (int)(rate * (.11 + random.NextDouble() * .26)); }
                flev[i] += (ftar[i] - flev[i]) * glide;
                float x = (float)(random.NextDouble() * 2.0 - 1.0), y = fb[i * 3] * (x - fx2[i]) - fb[i * 3 + 1] * fy1[i] - fb[i * 3 + 2] * fy2[i];
                fx2[i] = fx1[i]; fx1[i] = x; fy2[i] = fy1[i]; fy1[i] = y; sum += y * flev[i];
            }
            float muffle = 1f - Mathf.Exp(-2f * Mathf.PI * 650f / rate); m1 += (sum - m1) * muffle; m2 += (m1 - m2) * muffle; return m2;
        }
    }
}
