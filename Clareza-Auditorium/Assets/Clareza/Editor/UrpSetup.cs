using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Clareza
{
    // Rendering set-up for the Universal Render Pipeline, run while the scenes are being built.
    // URP is the one pipeline that runs on a PC, on Apple Vision Pro and on a standalone headset,
    // so the same project can be carried to each of them.
    public static class UrpSetup
    {
        const string Dir = "Assets/Clareza/Rendering";

        // Creates the pipeline and renderer assets, makes them the project's pipeline, and moves
        // every material that still uses a built-in shader onto the URP equivalent.
        public static void Pipeline()
        {
            PlayerSettings.colorSpace = ColorSpace.Linear;
            if (!AssetDatabase.IsValidFolder(Dir)) AssetDatabase.CreateFolder("Assets/Clareza", "Rendering");
            var data = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(Dir + "/ClarezaRenderer.asset");
            if (data == null)
            {
                data = ScriptableObject.CreateInstance<UniversalRendererData>();
                AssetDatabase.CreateAsset(data, Dir + "/ClarezaRenderer.asset");
                ResourceReloader.ReloadAllNullIn(data, UniversalRenderPipelineAsset.packagePath);
                if (data.postProcessData == null) data.postProcessData = AssetDatabase.LoadAssetAtPath<PostProcessData>("Packages/com.unity.render-pipelines.universal/Runtime/Data/PostProcessData.asset");
                Debug.Log("URP_POSTDATA " + (data.postProcessData != null));
                data.renderingMode = RenderingMode.ForwardPlus; // the room has more lights than plain forward allows per object
                AddOcclusion(data);
            }
            TuneOcclusion(data.rendererFeatures.FirstOrDefault(f => f != null));
            EditorUtility.SetDirty(data);
            var asset = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(Dir + "/Clareza.asset");
            if (asset == null)
            {
                asset = UniversalRenderPipelineAsset.Create(data);
                AssetDatabase.CreateAsset(asset, Dir + "/Clareza.asset");
            }
            var so = new SerializedObject(asset);
            Set(so, "m_SupportsHDR", 1); Set(so, "m_MSAA", 4);
            Set(so, "m_MainLightShadowmapResolution", 4096); Set(so, "m_AdditionalLightsShadowmapResolution", 4096);
            Set(so, "m_AdditionalLightsRenderingMode", 1); Set(so, "m_AdditionalLightsPerObjectLimit", 8);
            Set(so, "m_AdditionalLightShadowsSupported", 1); Set(so, "m_MainLightShadowsSupported", 1);
            Set(so, "m_SoftShadowsSupported", 1); Set(so, "m_SoftShadowQuality", 3);
            Set(so, "m_ReflectionProbeBlending", 1); Set(so, "m_ReflectionProbeBoxProjection", 1);
            var dist = so.FindProperty("m_ShadowDistance"); if (dist != null) dist.floatValue = 60f;
            Set(so, "m_ShadowCascadeCount", 4);
            so.ApplyModifiedPropertiesWithoutUndo();
            GraphicsSettings.defaultRenderPipeline = asset;
            int level = QualitySettings.GetQualityLevel();
            for (int i = 0; i < QualitySettings.names.Length; i++) { QualitySettings.SetQualityLevel(i, false); QualitySettings.renderPipeline = asset; }
            QualitySettings.SetQualityLevel(level, false);
            Convert();
            AssetDatabase.SaveAssets();
            Debug.Log("URP_PIPELINE asset=" + asset.name + " renderer=" + data.name + " features=" + data.rendererFeatures.Count + " active=" + (GraphicsSettings.currentRenderPipeline != null ? GraphicsSettings.currentRenderPipeline.name : "none"));
        }

        static void Set(SerializedObject so, string name, int value)
        {
            var p = so.FindProperty(name);
            if (p == null) { Debug.LogWarning("URP_SETTING_MISSING " + name); return; }
            if (p.propertyType == SerializedPropertyType.Boolean) p.boolValue = value != 0; else p.intValue = value;
        }

        // Screen-space ambient occlusion. The feature's class is not public, so it is created by name.
        static void AddOcclusion(UniversalRendererData data)
        {
            var type = typeof(UniversalRendererData).Assembly.GetType("UnityEngine.Rendering.Universal.ScreenSpaceAmbientOcclusion");
            if (type == null) { Debug.LogWarning("URP_OCCLUSION unavailable"); return; }
            var feature = (ScriptableRendererFeature)ScriptableObject.CreateInstance(type);
            feature.name = "Room occlusion";
            AssetDatabase.AddObjectToAsset(feature, data);
            data.rendererFeatures.Add(feature);
            // The renderer keeps a second list of feature ids beside the feature list.
            var dso = new SerializedObject(data); dso.Update();
            var map = dso.FindProperty("m_RendererFeatureMap");
            if (map != null && AssetDatabase.TryGetGUIDAndLocalFileIdentifier(feature, out string guid, out long id))
            { map.arraySize = data.rendererFeatures.Count; map.GetArrayElementAtIndex(map.arraySize - 1).longValue = id; dso.ApplyModifiedPropertiesWithoutUndo(); }
        }

        static void TuneOcclusion(ScriptableRendererFeature feature)
        {
            if (feature == null) return;
            var fso = new SerializedObject(feature);
            var intensity = fso.FindProperty("m_Settings.Intensity"); if (intensity != null) intensity.floatValue = 1.0f;
            var radius = fso.FindProperty("m_Settings.Radius"); if (radius != null) radius.floatValue = 0.4f;
            var direct = fso.FindProperty("m_Settings.DirectLightingStrength"); if (direct != null) direct.floatValue = 0.25f;
            fso.ApplyModifiedPropertiesWithoutUndo(); EditorUtility.SetDirty(feature);
            Debug.Log("URP_OCCLUSION intensity=" + (intensity != null) + " radius=" + (radius != null) + " direct=" + (direct != null));
        }

        // The project's own plain surface, made for whichever pipeline is active.
        public static Material Surface()
        {
            const string path = "Assets/Clareza/Surface.mat";
            var surface = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (surface == null) { surface = Lit.New(Color.white); AssetDatabase.CreateAsset(surface, path); }
            return surface;
        }

        // Built-in Standard materials become URP Lit, keeping their textures and values.
        static void Convert()
        {
            var lit = Shader.Find("Universal Render Pipeline/Lit");
            int converted = 0; var other = new Dictionary<string, int>();
            foreach (var guid in AssetDatabase.FindAssets("t:Material", new[] { "Assets" }))
            {
                string path = AssetDatabase.GUIDToAssetPath(guid);
                foreach (var m in AssetDatabase.LoadAllAssetsAtPath(path).OfType<Material>())
                {
                    string name = m.shader != null ? m.shader.name : "missing";
                    if (name.StartsWith("Universal Render Pipeline/")) continue;
                    bool standard = name == "Standard" || name == "Standard (Specular setup)";
                    bool legacy = name.StartsWith("Legacy Shaders/") || name == "Mobile/Diffuse" || name == "Mobile/Bumped Diffuse";
                    if ((!standard && !legacy) || !path.EndsWith(".mat")) { other[name] = (other.ContainsKey(name) ? other[name] : 0) + 1; continue; }
                    Texture main = m.HasProperty("_MainTex") ? m.GetTexture("_MainTex") : null;
                    Vector2 scale = m.HasProperty("_MainTex") ? m.GetTextureScale("_MainTex") : Vector2.one, offset = m.HasProperty("_MainTex") ? m.GetTextureOffset("_MainTex") : Vector2.zero;
                    Color color = m.HasProperty("_Color") ? m.GetColor("_Color") : Color.white;
                    Texture bump = m.HasProperty("_BumpMap") ? m.GetTexture("_BumpMap") : null; float bumpScale = m.HasProperty("_BumpScale") ? m.GetFloat("_BumpScale") : 1f;
                    Texture metal = m.HasProperty("_MetallicGlossMap") ? m.GetTexture("_MetallicGlossMap") : null;
                    Texture spec = m.HasProperty("_SpecGlossMap") ? m.GetTexture("_SpecGlossMap") : null; Color specColor = m.HasProperty("_SpecColor") ? m.GetColor("_SpecColor") : new Color(.2f, .2f, .2f);
                    float metallic = m.HasProperty("_Metallic") ? m.GetFloat("_Metallic") : 0f;
                    float smooth = m.HasProperty("_Glossiness") ? m.GetFloat("_Glossiness") : (legacy ? 0.1f : 0.5f);
                    float mapScale = m.HasProperty("_GlossMapScale") ? m.GetFloat("_GlossMapScale") : 1f;
                    Texture occ = m.HasProperty("_OcclusionMap") ? m.GetTexture("_OcclusionMap") : null; float occStrength = m.HasProperty("_OcclusionStrength") ? m.GetFloat("_OcclusionStrength") : 1f;
                    bool emit = m.IsKeywordEnabled("_EMISSION"); Texture emitMap = m.HasProperty("_EmissionMap") ? m.GetTexture("_EmissionMap") : null; Color emitColor = m.HasProperty("_EmissionColor") ? m.GetColor("_EmissionColor") : Color.black;
                    int mode = m.HasProperty("_Mode") ? (int)m.GetFloat("_Mode") : (name.Contains("Transparent/Cutout") ? 1 : name.Contains("Transparent") ? 3 : 0);
                    float cutoff = m.HasProperty("_Cutoff") ? m.GetFloat("_Cutoff") : 0.5f;
                    bool specular = name == "Standard (Specular setup)";

                    m.shader = lit;
                    foreach (var k in m.shaderKeywords) m.DisableKeyword(k);
                    m.SetTexture("_BaseMap", main); m.SetTextureScale("_BaseMap", scale); m.SetTextureOffset("_BaseMap", offset); m.SetColor("_BaseColor", color);
                    m.SetTexture("_BumpMap", bump); m.SetFloat("_BumpScale", bumpScale); if (bump != null) m.EnableKeyword("_NORMALMAP");
                    m.SetFloat("_WorkflowMode", specular ? 0f : 1f);
                    if (specular) { m.EnableKeyword("_SPECULAR_SETUP"); m.SetTexture("_SpecGlossMap", spec); m.SetColor("_SpecColor", specColor); if (spec != null) m.EnableKeyword("_METALLICSPECGLOSSMAP"); }
                    else { m.SetTexture("_MetallicGlossMap", metal); m.SetFloat("_Metallic", metallic); if (metal != null) m.EnableKeyword("_METALLICSPECGLOSSMAP"); }
                    m.SetFloat("_Smoothness", (metal != null || spec != null) ? mapScale : smooth);
                    m.SetTexture("_OcclusionMap", occ); m.SetFloat("_OcclusionStrength", occStrength); if (occ != null) m.EnableKeyword("_OCCLUSIONMAP");
                    if (emit) { m.EnableKeyword("_EMISSION"); m.SetTexture("_EmissionMap", emitMap); m.SetColor("_EmissionColor", emitColor); m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.BakedEmissive; }
                    // Rendering mode: 0 opaque, 1 cut-out, 2 fade, 3 transparent.
                    m.SetFloat("_Cutoff", cutoff); m.SetFloat("_AlphaClip", mode == 1 ? 1f : 0f); if (mode == 1) m.EnableKeyword("_ALPHATEST_ON");
                    bool clear = mode >= 2;
                    m.SetFloat("_Surface", clear ? 1f : 0f); m.SetFloat("_Blend", mode == 3 ? 1f : 0f);
                    m.SetFloat("_SrcBlend", clear ? (mode == 3 ? (float)BlendMode.One : (float)BlendMode.SrcAlpha) : (float)BlendMode.One);
                    m.SetFloat("_DstBlend", clear ? (float)BlendMode.OneMinusSrcAlpha : (float)BlendMode.Zero);
                    m.SetFloat("_ZWrite", clear ? 0f : 1f);
                    if (clear) { m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT"); if (mode == 3) m.EnableKeyword("_ALPHAPREMULTIPLY_ON"); m.SetOverrideTag("RenderType", "Transparent"); }
                    else m.SetOverrideTag("RenderType", mode == 1 ? "TransparentCutout" : "Opaque");
                    m.renderQueue = clear ? (int)RenderQueue.Transparent : mode == 1 ? (int)RenderQueue.AlphaTest : (int)RenderQueue.Geometry;
                    m.SetShaderPassEnabled("DepthOnly", !clear); m.SetShaderPassEnabled("ShadowCaster", !clear);
                    EditorUtility.SetDirty(m); converted++;
                }
            }
            Debug.Log("URP_MATERIALS converted=" + converted + " left=" + string.Join("; ", other.Select(kv => kv.Key + " x" + kv.Value)));
        }

        // Scene set-up: effects, the room's reflection capture and a matte board.
        public static void Apply(Vector3 boardCenter)
        {
            // URP dims spot and point lights with the square of distance, where the built-in pipeline used a
            // gentler curve. The room was lit for the old curve, so its lamps are raised to give the same light
            // at the distances this room has (3 to 7 m).
            foreach (var l in Object.FindObjectsByType<Light>(FindObjectsSortMode.None))
                if (l.type == LightType.Spot || l.type == LightType.Point) { l.intensity *= 3.2f; l.range *= 1.6f; }
            foreach (var l in Object.FindObjectsByType<Light>(FindObjectsSortMode.None))
                Debug.Log("REALISM_LIGHT " + l.name + " type=" + l.type + " intensity=" + l.intensity + " range=" + l.range + " shadows=" + l.shadows + " pos=" + l.transform.position);
            var near = Object.FindObjectsByType<Renderer>(FindObjectsSortMode.None).Where(r => Vector3.Distance(r.bounds.center, boardCenter) < 45f).ToArray();
            var room = near[0].bounds; foreach (var r in near) room.Encapsulate(r.bounds);
            var shaders = near.SelectMany(r => r.sharedMaterials).Where(m => m != null).GroupBy(m => m.shader.name).Select(g => g.Key + " x" + g.Count());
            Debug.Log("REALISM_ROOM renderers=" + near.Length + " size=" + room.size + " shaders=" + string.Join("; ", shaders));

            AddQuality();

            // One reflection capture of the room, taken once when the scene starts.
            var probe = new GameObject("Clareza room reflection").AddComponent<ReflectionProbe>();
            probe.mode = ReflectionProbeMode.Realtime; probe.refreshMode = ReflectionProbeRefreshMode.OnAwake; probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.NoTimeSlicing;
            probe.transform.position = new Vector3(room.center.x, boardCenter.y + 1f, room.center.z);
            probe.size = room.size + Vector3.one; probe.boxProjection = true; probe.resolution = 256; probe.hdr = true;

            // The board must stay readable: matte, with no mirror-like glare.
            var board = Object.FindObjectsByType<Renderer>(FindObjectsSortMode.None).First(r => r.name == "Blackboard");
            var mats = board.sharedMaterials;
            for (int i = 0; i < mats.Length; i++)
            {
                string boardPath = "Assets/Clareza/BoardSurface" + i + ".mat";
                AssetDatabase.DeleteAsset(boardPath);
                var matte = new Material(mats[i]);
                if (matte.HasProperty("_Smoothness")) matte.SetFloat("_Smoothness", 0.05f);
                if (matte.HasProperty("_SpecularHighlights")) matte.SetFloat("_SpecularHighlights", 0f);
                if (matte.HasProperty("_EnvironmentReflections")) matte.SetFloat("_EnvironmentReflections", 0f);
                matte.EnableKeyword("_SPECULARHIGHLIGHTS_OFF"); matte.EnableKeyword("_ENVIRONMENTREFLECTIONS_OFF");
                AssetDatabase.CreateAsset(matte, boardPath);
                mats[i] = matte;
            }
            board.sharedMaterials = mats;
        }

        // The object that applies the quality levels to whichever camera the scene uses.
        public static void AddQuality()
        {
            var quality = new GameObject("Clareza visual quality").AddComponent<VisualQuality>();
            quality.full = Profile(Dir + "/RealismFull.asset", true);
            quality.light = Profile(Dir + "/RealismLight.asset", false);
            var data = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(Dir + "/ClarezaRenderer.asset");
            quality.occlusion = data.rendererFeatures.FirstOrDefault();
        }

        static VolumeProfile Profile(string path, bool heavy)
        {
            var existing = AssetDatabase.LoadAssetAtPath<VolumeProfile>(path);
            if (existing != null && existing.components.Count > 0) return existing; // shared by every scene in one build
            AssetDatabase.DeleteAsset(path);
            var profile = ScriptableObject.CreateInstance<VolumeProfile>();
            AssetDatabase.CreateAsset(profile, path);
            var parts = new List<VolumeComponent>();
            var tone = profile.Add<Tonemapping>(); tone.mode.Override(TonemappingMode.ACES); parts.Add(tone);
            var grade = profile.Add<ColorAdjustments>(); grade.postExposure.Override(0.4f); grade.contrast.Override(6f); grade.saturation.Override(-4f); parts.Add(grade);
            var white = profile.Add<WhiteBalance>(); white.temperature.Override(5f); parts.Add(white);
            if (heavy)
            {
                var bloom = profile.Add<Bloom>(); bloom.intensity.Override(0.4f); bloom.threshold.Override(1.05f); bloom.scatter.Override(0.6f); parts.Add(bloom);
                var vignette = profile.Add<Vignette>(); vignette.intensity.Override(0.18f); vignette.smoothness.Override(0.45f); parts.Add(vignette);
            }
            foreach (var c in parts) { c.hideFlags = HideFlags.HideInHierarchy | HideFlags.HideInInspector; AssetDatabase.AddObjectToAsset(c, profile); }
            EditorUtility.SetDirty(profile); AssetDatabase.SaveAssets();
            return profile;
        }
    }
}
