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
        void Awake()
        {
            var t = gameObject.AddComponent<TextMesh>();
            t.fontSize = 96; t.characterSize = size; t.anchor = anchor; t.alignment = TextAlignment.Left; t.color = color; t.text = text;
        }
    }
}
