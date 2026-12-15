using UnityEngine;

namespace Clareza
{
    // The sound of the water falling down the fountain wall into its basin: a steady rush with spray on top and
    // the odd splash, made as it plays. It sits at the fountain, so it is loud beside the basin, softer across the
    // hall, comes from its direction and is muffled by anything in between (HallSound). M turns it off with the rest.
    [RequireComponent(typeof(AudioSource))]
    public class HallWaterfall : MonoBehaviour
    {
        // A gentle water wall: 56 dB at 1 m. Louder and its echo would fill the hall above the room tone and drown
        // conversation (Docs/SOUND-DESIGN.md). The 9 m wide sheet acts as a line source out to 9/pi = 2.9 m.
                const float LineTo = 2.9f;
        AudioReverbFilter echo;
        volatile float wantL, wantR, wantCut = 9000f;
        float gainL, gainR, cut = 9000f, rush1, rush2, sprayLow, swell = 1f, swellTarget = 1f, mute1, mute2;
        float rate = 48000f; int swellHold; System.Random random = new System.Random(31);
        float splash, splashFreq, splashPhase; double power; int counted; float lastLevel;
        public float LastLevel { get { return lastLevel; } }

        public static HallWaterfall At(Vector3 place)
        {
            var g = new GameObject("Waterfall"); g.transform.position = place;
            var src = g.AddComponent<AudioSource>();
            var ones = AudioClip.Create("steady", 4800, 1, AudioSettings.outputSampleRate, false); var d = new float[4800]; for (int i = 0; i < d.Length; i++) d[i] = 1f; ones.SetData(d, 0);
            src.clip = ones; src.loop = true; src.spatialBlend = 0f; src.volume = 1f;
            var w = g.AddComponent<HallWaterfall>();
            w.echo = g.AddComponent<AudioReverbFilter>(); HallSound.Configure(w.echo);
            src.Play(); return w;
        }

        void Awake() { rate = AudioSettings.outputSampleRate; }

        void Update()
        {
            var p = HallSound.From(transform.position, 1f, LineTo, false);
            wantL = p.left; wantR = p.right; wantCut = p.cutoff;
            if (echo != null) HallSound.Echo(echo, p);
        }

        float Noise() { return (float)(random.NextDouble() * 2.0 - 1.0); }

        void OnAudioFilterRead(float[] data, int channels)
        {
            float kRush = 1f - Mathf.Exp(-2f * Mathf.PI * 1600f / rate), kSpray = 1f - Mathf.Exp(-2f * Mathf.PI * 5200f / rate);
            float ease = 1f - Mathf.Exp(-1f / (rate * .08f)), slow = 1f - Mathf.Exp(-1f / (rate * .6f));
            float tl = wantL, tr = wantR, tc = wantCut; bool on = HallAmbience.On;
            for (int n = 0; n < data.Length; n += channels)
            {
                // The rush: noise with its top taken off, twice, so it is full and soft. The spray: the hiss above it.
                float x = Noise();
                rush1 += (x - rush1) * kRush; rush2 += (rush1 - rush2) * kRush;
                sprayLow += (x - sprayLow) * kSpray; float spray = x - sprayLow;
                // The flow swells and settles slowly, as falling water does.
                if (--swellHold <= 0) { swellTarget = .75f + (float)random.NextDouble() * .4f; swellHold = (int)(rate * (.4 + random.NextDouble() * 1.4)); }
                swell += (swellTarget - swell) * slow;
                // Now and then a drop lands in the basin: a short falling tone that dies away.
                if (splash < .002f && random.NextDouble() < 18.0 / rate) { splash = .25f + (float)random.NextDouble() * .35f; splashFreq = 500f + (float)random.NextDouble() * 900f; }
                float drop = 0f; if (splash > .002f) { splashPhase += 2f * Mathf.PI * splashFreq / rate; splashFreq *= 1.00004f; drop = Mathf.Sin(splashPhase) * splash; splash *= .9993f; }
                float v = (rush2 * 2.6f + spray * .32f + drop * .12f) * swell * (.063f / .35f) * (on ? 1f : 0f); // the mix measures about 0.35 before this: 56 dB at 1 m
                // Placed in the room: muffled by what is in the way, then left and right.
                cut += (tc - cut) * ease; float k = 1f - Mathf.Exp(-2f * Mathf.PI * cut / rate);
                mute1 += (v - mute1) * k; mute2 += (mute1 - mute2) * k;
                gainL += (tl - gainL) * ease; gainR += (tr - gainR) * ease;
                float l = mute2 * gainL, r = mute2 * gainR;
                power += l * l + r * r; counted += 2; if (counted >= rate) { lastLevel = (float)System.Math.Sqrt(power / counted); power = 0; counted = 0; }
                if (channels == 1) data[n] = (l + r) * .5f;
                else { data[n] = l; data[n + 1] = r; for (int c = 2; c < channels; c++) data[n + c] = 0f; }
            }
        }
    }
}
