using UnityEngine;

namespace Clareza
{
    // Lettering on a wall, desk or board in the hall. Made when the scene starts, the same way the lesson board's text is.
    public class HallText : MonoBehaviour
    {
        [TextArea] public string text;
        public float size = 0.1f;
        public Color color = Color.white;
        public TextAnchor anchor = TextAnchor.MiddleCenter;
        public Material surface; // a material that lets walls and people hide the lettering
        Font font; Material made;
        void Awake()
        {
            var t = gameObject.AddComponent<TextMesh>();
            font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            if (font != null) t.font = font;
            t.fontSize = 96; t.characterSize = size; t.anchor = anchor; t.alignment = TextAlignment.Left; t.color = color; t.text = text;
            var r = GetComponent<MeshRenderer>(); if (font == null || r == null) return;
            if (surface != null && surface.shader != null && surface.shader.isSupported)
            {
                made = new Material(surface); made.mainTexture = font.material.mainTexture; r.sharedMaterial = made;
                Font.textureRebuilt += Rebuilt;
            }
            else r.sharedMaterial = font.material;
        }
        void Rebuilt(Font f) { if (f == font && made != null) made.mainTexture = font.material.mainTexture; }
        void OnDestroy() { Font.textureRebuilt -= Rebuilt; if (made != null) Destroy(made); }
    }
}
