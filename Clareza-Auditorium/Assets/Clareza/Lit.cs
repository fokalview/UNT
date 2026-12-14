using UnityEngine;

namespace Clareza
{
    // One place that knows which shader the project's own surfaces use, so the code that
    // builds objects at run time does not name a render pipeline.
    public static class Lit
    {
        public static Material New(Color color, float smoothness = 0.5f, bool glow = false, float glowStrength = 0.35f)
        {
            var shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            var m = new Material(shader); m.color = color;
            if (m.HasProperty("_Smoothness")) m.SetFloat("_Smoothness", smoothness);
            if (m.HasProperty("_Glossiness")) m.SetFloat("_Glossiness", smoothness);
            if (glow) { m.EnableKeyword("_EMISSION"); m.SetColor("_EmissionColor", color * glowStrength); m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.RealtimeEmissive; }
            return m;
        }
    }
}
