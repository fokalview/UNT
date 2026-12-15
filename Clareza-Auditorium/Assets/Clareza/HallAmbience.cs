using UnityEngine;

namespace Clareza
{
    // The sound of the hall: a soft bed of room tone (pink noise, 42 dB: see Docs/SOUND-DESIGN.md) and, under it, the murmur of people talking
    // somewhere else in the building, muffled so no words can be made out. Both are made as they play, so
    // there is no recording to loop or to ship. M turns the sound off and on; the choice is remembered.
    // It sits beside the listener and adds its sound to whatever else is playing.
    public class HallAmbience : MonoBehaviour
    {
        public const string Key = "Clareza.Ambience";
        // Room tone at 42 dB, the level of a calm, grand hall: -38 dBFS, 0.0126 RMS. It is pink rather than white (each
        // octave as loud as the next), which is how real air handling and distant activity sound, and is less hissy.
        public const float NoiseLevel = 0.0126f;
        public const float MurmurLevel = 0.06f;  // distant voices sit below the noise
        public static float Spread = 1f;          // how much of the murmur comes from everywhere at once; 0 when the hall places it in the room
        const int Voices = 7;

        public static bool On = true;            // the hall's murmuring groups follow the same switch
        float tone = 1f, toneWant = 1f;     // the room tone's level where the visitor stands (lounge, meeting)
        volatile bool on; float fade;            // fade avoids a click when the sound starts or stops
        float rate = 48000f; System.Random random = new System.Random(7);
        float p0, p1, p2;                        // the pink noise filter's memory
        float murmurL1, murmurL2, murmurR1, murmurR2; // two gentle low-pass stages per ear: the muffling
        readonly float[] b0 = new float[Voices], a1 = new float[Voices], a2 = new float[Voices];
        readonly float[] x1 = new float[Voices], x2 = new float[Voices], y1 = new float[Voices], y2 = new float[Voices];
        readonly float[] level = new float[Voices], target = new float[Voices], pan = new float[Voices]; readonly int[] hold = new int[Voices];

        void Awake()
        {
            rate = AudioSettings.outputSampleRate; on = On = PlayerPrefs.GetInt(Key, 1) == 1;
            for (int i = 0; i < Voices; i++)
            {
                // Each voice is noise shaped around the pitch range where speech carries, rising and falling at the pace of syllables.
                float f = 220f + 70f * i, q = 3.5f, w = 2f * Mathf.PI * f / rate, alpha = Mathf.Sin(w) / (2f * q), a0 = 1f + alpha;
                b0[i] = alpha / a0; a1[i] = -2f * Mathf.Cos(w) / a0; a2[i] = (1f - alpha) / a0; pan[i] = (i + .5f) / Voices;
            }
        }

        void Update()
        {
            toneWant = HallSound.RoomTone();
            if (Input.GetKeyDown(KeyCode.M)) { on = !on; On = on; PlayerPrefs.SetInt(Key, on ? 1 : 0); PlayerPrefs.Save(); Debug.Log("HALL_SOUND on=" + on); }
        }

        float Noise() { return (float)(random.NextDouble() * 2.0 - 1.0); }

        void OnAudioFilterRead(float[] data, int channels)
        {
            float step = 1f / (rate * 1.5f), smooth = 1f - Mathf.Exp(-2f * Mathf.PI * 7000f / rate), muffle = 1f - Mathf.Exp(-2f * Mathf.PI * 520f / rate), glide = 1f - Mathf.Exp(-1f / (rate * .045f));
            for (int n = 0; n < data.Length; n += channels)
            {
                fade = Mathf.Clamp01(fade + (on ? step : -step)); if (fade <= 0f) continue;
                float w = Noise(); p0 = .99765f * p0 + w * .0990460f; p1 = .963f * p1 + w * .2965164f; p2 = .57f * p2 + w * 1.0526913f;
                float pink = (p0 + p1 + p2 + w * .1848f) / 1.7056f; // 1.7056: its RMS before scaling, so it lands on NoiseLevel
                float left = 0f, right = 0f;
                for (int i = 0; i < Voices; i++)
                {
                    if (--hold[i] <= 0) { target[i] = random.NextDouble() < .28 ? 0f : (float)random.NextDouble(); hold[i] = (int)(rate * (.11 + random.NextDouble() * .26)); }
                    level[i] += (target[i] - level[i]) * glide;
                    float x = Noise(), y = b0[i] * (x - x2[i]) - a1[i] * y1[i] - a2[i] * y2[i];
                    x2[i] = x1[i]; x1[i] = x; y2[i] = y1[i]; y1[i] = y;
                    float v = y * level[i]; left += v * (1f - pan[i]); right += v * pan[i];
                }
                murmurL1 += (left - murmurL1) * muffle; murmurL2 += (murmurL1 - murmurL2) * muffle;
                murmurR1 += (right - murmurR1) * muffle; murmurR2 += (murmurR1 - murmurR2) * muffle;
                tone += (toneWant - tone) * .00005f;     // eases over about half a second
                float bed = pink * NoiseLevel * tone;
                float l = (bed + murmurL2 * MurmurLevel * 16f * Spread) * fade, r = (bed + murmurR2 * MurmurLevel * 16f * Spread) * fade;
                if (channels == 1) data[n] += (l + r) * .5f;
                else { data[n] += l; data[n + 1] += r; }
            }
        }
    }
}
