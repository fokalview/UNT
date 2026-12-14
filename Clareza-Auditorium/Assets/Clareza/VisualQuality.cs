using UnityEngine;
using UnityEngine.Rendering.PostProcessing;

namespace Clareza
{
    // Applies the room's rendering quality to the learner camera, which is created at run time.
    // Level 0 is the plain image; level 1 adds tone mapping and colour grading; level 2 adds
    // ambient occlusion, bloom and anti-aliasing. The level is remembered between sessions.
    // F9 cycles it. Per-frame effects cost the most on a headset, so lower levels must stay usable.
    public class VisualQuality : MonoBehaviour
    {
        public PostProcessProfile full;
        public PostProcessProfile light;
        public PostProcessResources resources;
        public const string Key = "Clareza.Visual";
        public static int Level = 2;
        public static bool Clean; // true hides the interface so a capture shows only the room
        static VisualQuality current;
        public static Camera Target; // the learner camera, handed over by the app that creates it
        public static void Set(int level) { Level = Mathf.Clamp(level, 0, 2); if (current != null) current.Apply(); }
        Camera wired; PostProcessVolume volume; PostProcessLayer layer;

        void Awake()
        {
            current = this; Level = Mathf.Clamp(PlayerPrefs.GetInt(Key, 2), 0, 2);
            gameObject.layer = 1; // TransparentFX: used only to address this volume
            volume = gameObject.AddComponent<PostProcessVolume>();
            volume.isGlobal = true; volume.priority = 1;
            Apply();
        }

        void LateUpdate()
        {
            if (Input.GetKeyDown(KeyCode.F9)) { Level = (Level + 1) % 3; PlayerPrefs.SetInt(Key, Level); PlayerPrefs.Save(); Apply(); }
            var cam = Target != null ? Target : Camera.main;
            if (cam == null || cam == wired) return;
            wired = cam; cam.allowHDR = true; cam.allowMSAA = true;
            layer = cam.GetComponent<PostProcessLayer>();
            if (layer == null) { layer = cam.gameObject.AddComponent<PostProcessLayer>(); layer.Init(resources); }
            layer.volumeTrigger = cam.transform; layer.volumeLayer = 1 << 1;
            Apply();
            Debug.Log("VISUAL_QUALITY level=" + Level + " hdr=" + cam.allowHDR + " colorSpace=" + QualitySettings.activeColorSpace + " profile=" + (volume.sharedProfile != null ? volume.sharedProfile.name : "none") + " effects=" + (volume.sharedProfile != null ? volume.sharedProfile.settings.Count : 0));
        }

        void Apply()
        {
            if (volume != null) { volume.sharedProfile = Level == 2 ? full : light; volume.enabled = Level > 0; }
            if (layer != null)
            {
                layer.enabled = Level > 0;
                layer.antialiasingMode = Level == 2 ? PostProcessLayer.Antialiasing.SubpixelMorphologicalAntialiasing : PostProcessLayer.Antialiasing.None;
            }
            Report();
        }

        // One line in the player log describing what is actually switched on.
        void Report()
        {
            var text = "VISUAL_STATE level=" + Level + " layer=" + (layer == null ? "none" : layer.enabled.ToString()) + " volume=" + (volume != null && volume.enabled) + " resources=" + (resources != null) + " uber=" + (resources != null && resources.shaders != null && resources.shaders.uber != null);
            if (layer != null) { var found = new System.Collections.Generic.List<PostProcessVolume>(); PostProcessManager.instance.GetActiveVolumes(layer, found); text += " activeVolumes=" + found.Count + " cameraLayerMask=" + layer.volumeLayer.value + " volumeObjectLayer=" + gameObject.layer; }
            if (volume != null && volume.sharedProfile != null) foreach (var s in volume.sharedProfile.settings) text += " " + (s == null ? "null-setting" : s.GetType().Name + ":" + s.enabled.value + "/" + s.active);
            Debug.Log(text);
        }
    }
}
