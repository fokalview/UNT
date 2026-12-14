using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Clareza
{
    // Applies the room's rendering quality to the learner camera, which is created at run time.
    // Level 0 is the plain image; level 1 adds tone mapping and colour grading; level 2 adds
    // ambient occlusion, bloom and anti-aliasing. The level is remembered between sessions.
    // F9 cycles it. Per-frame effects cost the most on a headset, so lower levels must stay usable.
    public class VisualQuality : MonoBehaviour
    {
        public VolumeProfile full;
        public VolumeProfile light;
        public ScriptableRendererFeature occlusion;
        public const string Key = "Clareza.Visual";
        public static int Level = 2;
        public static bool Clean; // true hides the interface so a capture shows only the room
        static VisualQuality current;
        public static Camera Target; // the learner camera, handed over by the app that creates it
        static readonly List<Camera> overlays = new List<Camera>();
        public static void Set(int level) { Level = Mathf.Clamp(level, 0, 2); if (current != null) current.Apply(); }

        // A camera drawn on top of the learner's view (the book). It joins the learner camera's stack.
        public static void Overlay(Camera cam)
        {
            cam.GetUniversalAdditionalCameraData().renderType = CameraRenderType.Overlay;
            overlays.Add(cam); if (current != null) current.wired = null;
        }

        Camera wired; Volume volume;

        void Awake()
        {
            current = this; Level = Mathf.Clamp(PlayerPrefs.GetInt(Key, 2), 0, 2);
            volume = gameObject.AddComponent<Volume>();
            volume.isGlobal = true; volume.priority = 1;
            Apply();
        }

        void LateUpdate()
        {
            if (Input.GetKeyDown(KeyCode.F9)) { Level = (Level + 1) % 3; PlayerPrefs.SetInt(Key, Level); PlayerPrefs.Save(); Apply(); }
            var cam = Target != null ? Target : Camera.main;
            if (cam == null || cam == wired) return;
            wired = cam; cam.allowHDR = true; cam.allowMSAA = true;
            var stack = cam.GetUniversalAdditionalCameraData().cameraStack;
            overlays.RemoveAll(c => c == null);
            foreach (var c in overlays) if (!stack.Contains(c)) stack.Add(c);
            Apply();
            Debug.Log("VISUAL_QUALITY level=" + Level + " hdr=" + cam.allowHDR + " colorSpace=" + QualitySettings.activeColorSpace + " pipeline=" + (GraphicsSettings.currentRenderPipeline != null ? GraphicsSettings.currentRenderPipeline.name : "built-in") + " overlays=" + stack.Count);
        }

        void Apply()
        {
            if (volume != null) { volume.sharedProfile = Level == 2 ? full : light; volume.enabled = Level > 0; }
            if (occlusion != null) occlusion.SetActive(Level == 2);
            if (wired != null)
            {
                var data = wired.GetUniversalAdditionalCameraData();
                data.renderPostProcessing = Level > 0;
                data.antialiasing = Level == 2 ? AntialiasingMode.SubpixelMorphologicalAntiAliasing : AntialiasingMode.None;
                data.antialiasingQuality = AntialiasingQuality.High;
            }
            Debug.Log("VISUAL_STATE level=" + Level + " volume=" + (volume != null && volume.enabled) + " profile=" + (volume != null && volume.sharedProfile != null ? volume.sharedProfile.name + ":" + volume.sharedProfile.components.Count : "none") + " occlusion=" + (occlusion != null && occlusion.isActive) + " camera=" + (wired != null ? wired.name : "none"));
        }

        void OnDestroy() { if (current == this) { current = null; overlays.Clear(); } }
    }
}
