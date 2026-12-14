using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering.PostProcessing;

namespace Clareza
{
    // Rendering set-up for the auditorium, run while the scene is being built.
    // Built-in render pipeline only; nothing here replaces the room or its materials.
    public static class RealismSetup
    {
        public static void Apply(Vector3 boardCenter)
        {
            // Linear colour: lights add up the way real light does. Everything below is tuned for it.
            PlayerSettings.colorSpace = ColorSpace.Linear;

            // What the original scene is lit with, written to the build log for tuning.
            foreach (var l in Object.FindObjectsOfType<Light>())
                Debug.Log("REALISM_LIGHT " + l.name + " type=" + l.type + " intensity=" + l.intensity + " range=" + l.range + " shadows=" + l.shadows + " color=" + l.color + " pos=" + l.transform.position + " active=" + l.isActiveAndEnabled);
            var near = Object.FindObjectsOfType<Renderer>().Where(r => Vector3.Distance(r.bounds.center, boardCenter) < 45f).ToArray();
            var room = near[0].bounds; foreach (var r in near) room.Encapsulate(r.bounds);
            Debug.Log("REALISM_ROOM renderers=" + near.Length + " center=" + room.center + " size=" + room.size + " lightmapped=" + near.Count(r => r.lightmapIndex >= 0) + " probes=" + Object.FindObjectsOfType<ReflectionProbe>().Length + " skybox=" + (RenderSettings.skybox != null ? RenderSettings.skybox.name : "none"));

            var full = Profile("Assets/Clareza/RealismFull.asset", true);
            var light = Profile("Assets/Clareza/RealismLight.asset", false);
            var resources = AssetDatabase.FindAssets("t:PostProcessResources").Select(g => AssetDatabase.LoadAssetAtPath<PostProcessResources>(AssetDatabase.GUIDToAssetPath(g))).First(r => r != null);
            var quality = new GameObject("Clareza visual quality").AddComponent<VisualQuality>();
            quality.full = full; quality.light = light; quality.resources = resources;

            // One reflection capture of the room, taken once when the scene starts, so polished
            // surfaces reflect the room instead of an empty sky.
            var probe = new GameObject("Clareza room reflection").AddComponent<ReflectionProbe>();
            probe.mode = UnityEngine.Rendering.ReflectionProbeMode.Realtime;
            probe.refreshMode = UnityEngine.Rendering.ReflectionProbeRefreshMode.OnAwake;
            probe.timeSlicingMode = UnityEngine.Rendering.ReflectionProbeTimeSlicingMode.NoTimeSlicing;
            probe.transform.position = new Vector3(room.center.x, boardCenter.y + 1f, room.center.z);
            probe.size = room.size + Vector3.one; probe.boxProjection = true; probe.resolution = 256; probe.hdr = true;

            // The board must stay readable: a matte surface with no mirror-like glare from the lights or the reflection capture.
            var board = Object.FindObjectsOfType<Renderer>().First(r => r.name == "Blackboard");
            var mats = board.sharedMaterials;
            for (int i = 0; i < mats.Length; i++)
            {
                string boardPath = "Assets/Clareza/BoardSurface" + i + ".mat";
                AssetDatabase.DeleteAsset(boardPath);
                var matte = new Material(mats[i]);
                if (matte.HasProperty("_Glossiness")) matte.SetFloat("_Glossiness", 0.05f);
                if (matte.HasProperty("_SpecularHighlights")) matte.SetFloat("_SpecularHighlights", 0f);
                if (matte.HasProperty("_GlossyReflections")) matte.SetFloat("_GlossyReflections", 0f);
                matte.EnableKeyword("_SPECULARHIGHLIGHTS_OFF"); matte.EnableKeyword("_GLOSSYREFLECTIONS_OFF");
                AssetDatabase.CreateAsset(matte, boardPath);
                Debug.Log("REALISM_BOARD material " + i + " " + mats[i].name + " shader=" + mats[i].shader.name + " gloss=" + (mats[i].HasProperty("_Glossiness") ? mats[i].GetFloat("_Glossiness") : -1f) + " metallic=" + (mats[i].HasProperty("_Metallic") ? mats[i].GetFloat("_Metallic") : -1f));
                mats[i] = matte;
            }
            board.sharedMaterials = mats;

            QualitySettings.shadows = ShadowQuality.All;
            QualitySettings.shadowResolution = ShadowResolution.VeryHigh;
            QualitySettings.shadowProjection = ShadowProjection.CloseFit;
            QualitySettings.pixelLightCount = 8;
        }

        static PostProcessProfile Profile(string path, bool heavy)
        {
            AssetDatabase.DeleteAsset(path);
            var profile = ScriptableObject.CreateInstance<PostProcessProfile>();
            AssetDatabase.CreateAsset(profile, path);
            var grade = profile.AddSettings<ColorGrading>();
            grade.gradingMode.Override(GradingMode.HighDefinitionRange);
            grade.tonemapper.Override(Tonemapper.ACES);
            grade.postExposure.Override(0.4f); grade.contrast.Override(6f); grade.saturation.Override(-4f); grade.temperature.Override(5f);
            if (heavy)
            {
                var ao = profile.AddSettings<AmbientOcclusion>();
                ao.mode.Override(AmbientOcclusionMode.MultiScaleVolumetricObscurance);
                ao.intensity.Override(0.55f); ao.thicknessModifier.Override(1.2f);
                var bloom = profile.AddSettings<Bloom>();
                bloom.intensity.Override(0.4f); bloom.threshold.Override(1.05f); bloom.softKnee.Override(0.6f);
                var vignette = profile.AddSettings<Vignette>();
                vignette.intensity.Override(0.18f); vignette.smoothness.Override(0.45f);
            }
            // Effects are created switched off; the package's own editor switches them on when you add one by hand.
            foreach (var s in profile.settings) s.enabled.Override(true);
            foreach (var s in profile.settings) { s.hideFlags = HideFlags.HideInHierarchy | HideFlags.HideInInspector; AssetDatabase.AddObjectToAsset(s, profile); }
            EditorUtility.SetDirty(profile); AssetDatabase.SaveAssets();
            return profile;
        }
    }
}
