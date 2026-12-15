using UnityEngine;

namespace Clareza
{
    // How a sound at a place in the hall reaches the visitor: left and right, distance, a little duller from behind,
    // and muffled by anything solid in between. Unity does not place sound that a script makes, so the hall's speakers
    // ask this instead.
    public static class HallSound
    {
        public static Transform Ear { get { return VisualQuality.Target != null ? VisualQuality.Target.transform : Camera.main != null ? Camera.main.transform : null; } }

        public struct Path { public float left, right, open; public int walls; }

        // near: within this many metres the sound is at full loudness.
        public static Path From(Vector3 source, float near)
        {
            var p = new Path { open = 1f }; var ear = Ear; if (ear == null) return p;
            var to = source - ear.position; float dist = to.magnitude; to.y = 0; float d = Mathf.Max(.1f, to.magnitude);
            var fwd = ear.forward; fwd.y = 0; fwd.Normalize(); var right = new Vector3(fwd.z, 0, -fwd.x);
            float side = Vector3.Dot(to / d, right), front = Vector3.Dot(to / d, fwd);
            float level = Mathf.Min(1f, near / d) * (front < 0 ? 1f + .25f * front : 1f), a = (side + 1f) * Mathf.PI / 4f;
            p.walls = Walls(ear.position, source, dist);
            p.open = Mathf.Pow(.35f, p.walls);                   // each wall in the way lets through about a third
            p.left = Mathf.Cos(a) * level * p.open; p.right = Mathf.Sin(a) * level * p.open;
            return p;
        }

        // Solid things on the straight line between the two points, not counting anything touching either end.
        public static int Walls(Vector3 from, Vector3 to, float dist)
        {
            if (dist < .3f) return 0;
            var hits = Physics.RaycastAll(from, (to - from) / dist, dist - .25f, ~0, QueryTriggerInteraction.Ignore);
            int n = 0; foreach (var h in hits) if (h.distance > .25f) n++;
            return Mathf.Min(n, 3);
        }

        // The brightness a sound keeps through what is in the way: full when open, dull through a wall.
        public static float Cutoff(float open) { return Mathf.Lerp(900f, 9000f, open); }
    }
}
