using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.SceneManagement;

namespace Clareza
{
    // The hall online: signs in to the Clareza server, takes a place in a hall instance, sends where the visitor is and
    // shows everyone else there as a person who walks, stands and sits. Sitting, private meetings, friends and parties
    // go through the server, which also decides who may hear whom; HallVoice carries the voices.
    // Tab opens the people panel. Offline, the hall works as before, with its scripted visitors.
    public class HallNet : MonoBehaviour
    {
        // Kept for the whole run, so a trip to the classes and back does not ask again.
        public static string Server = "", Token, MyId, MyName, OrgId, OrgName;
        public static HallNet Current;
        public static bool Typing { get { return Current != null && Current.panel; } }
        public static bool Testing { get { return Current != null && Current.testing; } }
        public bool Online { get { return entered; } }
        public bool Seated { get { return state != null && !string.IsNullOrEmpty(state.circle); } }
        public HallState State { get { return state; } }

        [Serializable] public class Pos { public float x, z, yaw; }
        [Serializable] public class HallPerson { public string id, username, circle, hear, heardBy; public bool observer, friend; public float x, z, yaw, distance; }
        [Serializable] public class HallCircle { public string id; public int seats, taken; public float x, z; public bool meeting, startedByMe; }
        [Serializable] public class HallState { public int instance, capacity; public bool openTalk, observer, observed; public string circle; public Pos me; public float earshot, ring; public HallPerson[] people = new HallPerson[0]; public HallCircle[] circles = new HallCircle[0]; }
        [Serializable] class Membership { public string orgId, name, role; }
        [Serializable] class LoginResult { public string token, id, username; public Membership[] memberships = new Membership[0]; }
        [Serializable] class Where { public string place, title; public int instance; }
        [Serializable] class Friend { public string id, username, state; public Where where; }
        [Serializable] class Friends { public Friend[] items = new Friend[0]; }
        [Serializable] class Member { public string id, username; public bool leader; }
        [Serializable] class Party { public string id, leaderId; public Member[] members = new Member[0]; public Member[] invited = new Member[0]; }
        [Serializable] class PartyInvite { public string id, fromName; }
        [Serializable] class MyParty { public Party party; public PartyInvite[] invites = new PartyInvite[0]; }

        LobbyPreview visitor; HallState state; bool entered, panel, busy, testing;
        string user = "", pass = "", note = "", friendName = "", reportFor = "", reportWhy = ""; float noteUntil;
        Membership[] orgs = new Membership[0];
        float nextPoll, nextMove, nextSocial; string sent = "";
        readonly Dictionary<string, Remote> people = new Dictionary<string, Remote>();
        readonly List<GameObject> library = new List<GameObject>(), scripted = new List<GameObject>();
        Friends friends = new Friends(); MyParty party = new MyParty();
        Vector2 scroll; HallVoice voice;
        static readonly string[] Lounge = HallSound.LoungeNames;

        public static HallNet Attach(LobbyPreview visitor)
        {
            var n = visitor.gameObject.AddComponent<HallNet>(); n.visitor = visitor; return n;
        }

        void Start()
        {
            Current = this;
            var lib = GameObject.Find("Clareza hall/Avatar library") ?? FindInactive("Avatar library");
            if (lib != null) foreach (Transform t in lib.transform) library.Add(t.gameObject);
            foreach (var g in FindObjectsByType<Transform>(FindObjectsInactive.Include, FindObjectsSortMode.None)) if (g.name.StartsWith("Scripted visitor")) scripted.Add(g.gameObject);
            Server = Env("CLAREZA_SERVER", PlayerPrefs.GetString("Clareza.Server", string.IsNullOrEmpty(Server) ? "http://127.0.0.1:8787" : Server));
            user = PlayerPrefs.GetString("Clareza.OnlineUser", string.IsNullOrEmpty(LobbyPreview.FromApp) ? "" : LobbyPreview.FromApp);
            testing = Array.IndexOf(Environment.GetCommandLineArgs(), "--hall-net-test") >= 0;
            if (testing) { user = Env("CLAREZA_HALL_USER", ""); pass = Env("CLAREZA_HALL_PASSWORD", ""); HallVoice.TestTone = true; StartCoroutine(SelfTest()); }
            else if (Token != null) StartCoroutine(Enter(null));               // back from the classes: straight in
            else if (!LobbyPreview.Shot) panel = true;                          // first visit: offer to go online
        }
        static string Env(string k, string d) { var v = Environment.GetEnvironmentVariable(k); return string.IsNullOrEmpty(v) ? d : v; }
        static GameObject FindInactive(string name) { foreach (var t in FindObjectsByType<Transform>(FindObjectsInactive.Include, FindObjectsSortMode.None)) if (t.name == name) return t.gameObject; return null; }
        void Say(string s, float seconds = 6f) { note = s; noteUntil = Time.time + seconds; Debug.Log("HALL_NET_NOTE " + s); }

        // ---------- talking to the server ----------
        public IEnumerator Call(string method, string path, string body, Action<string> ok, Action<long, string> failed = null)
        {
            using (var r = new UnityWebRequest(Server.TrimEnd('/') + path, method))
            {
                if (body != null) { r.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body)); r.SetRequestHeader("Content-Type", "application/json"); }
                r.downloadHandler = new DownloadHandlerBuffer(); r.timeout = 15;
                if (Token != null) r.SetRequestHeader("Authorization", "Bearer " + Token);
                yield return r.SendWebRequest();
                string text = r.downloadHandler.text ?? "";
                if (r.result == UnityWebRequest.Result.Success) { ok?.Invoke(text); yield break; }
                var m = Regex.Match(text, "\"error\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
                string why = m.Success ? Regex.Unescape(m.Groups[1].Value) : r.responseCode == 0 ? "Cannot reach the Clareza server at " + Server + "." : "The server said " + r.responseCode + ".";
                if (r.responseCode == 401) { Token = null; LeaveLocally(); panel = true; why = "Please sign in again."; }
                if (failed != null) failed(r.responseCode, why); else Say(why);
            }
        }
        public static string Json(string s) { return s == null ? "null" : "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r") + "\""; }
        static string F(float v) { return v.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture); }
        string H { get { return "/v1/orgs/" + OrgId + "/hall"; } }

        IEnumerator SignIn()
        {
            busy = true; bool ok = false;
            yield return Call("POST", "/v1/auth/login", "{\"username\":" + Json(user.Trim()) + ",\"password\":" + Json(pass) + "}", t =>
            {
                var r = JsonUtility.FromJson<LoginResult>(t); Token = r.token; MyId = r.id; MyName = r.username; orgs = r.memberships; ok = true;
            }, (c, why) => Say(why));
            pass = ""; busy = false;
            if (!ok) yield break;
            PlayerPrefs.SetString("Clareza.OnlineUser", user.Trim()); PlayerPrefs.SetString("Clareza.Server", Server); PlayerPrefs.Save();
            if (orgs.Length == 0) { Say("This account is not in an organization yet. Join one with an invite in the web lobby first.", 10); Token = null; yield break; }
            var saved = PlayerPrefs.GetString("Clareza.Org", ""); var o = orgs.FirstOrDefault(x => x.orgId == saved) ?? orgs[0];
            OrgId = o.orgId; OrgName = o.name;
            yield return Enter(null);
        }

        IEnumerator Enter(string follow)
        {
            busy = true;
            string body = follow == null ? "{}" : "{\"follow\":" + Json(follow) + "}";
            yield return Call("POST", H + "/enter", body, t => { state = JsonUtility.FromJson<HallState>(t); entered = true; }, (c, why) => Say(why, 10));
            busy = false;
            if (!entered) yield break;
            PlayerPrefs.SetString("Clareza.Org", OrgId); PlayerPrefs.Save();
            panel = false; visitor.PlaceAt(new Vector3(state.me.x, 0, state.me.z), state.me.yaw); sent = "";
            foreach (var g in scripted) g.SetActive(false);                    // real people now; the scripted ones step aside
            if (voice == null) { voice = gameObject.AddComponent<HallVoice>(); voice.Begin(this); }
            Apply(state);
            Say("Online in " + OrgName + ", hall " + state.instance + ". Tab for people, N for your microphone.");
            Debug.Log("HALL_NET_ENTERED instance=" + state.instance + " people=" + state.people.Length);
        }

        public IEnumerator GoOffline()
        {
            if (entered) yield return Call("POST", H + "/leave", "{}", t => { }, (c, w) => { });
            LeaveLocally();
        }
        void LeaveLocally()
        {
            entered = false; state = null;
            if (voice != null) { voice.Stop(); Destroy(voice); voice = null; }
            foreach (var p in people.Values) Destroy(p.root); people.Clear();
            foreach (var g in scripted) if (g != null) g.SetActive(true);
            HallSound.Meeting = -1; visitor.ShowRings(new bool[Lounge.Length], -1); visitor.SetSeated(false);
        }
        bool quitting; void OnApplicationQuit() { quitting = true; } // the program is closing: the server lets the place lapse
        void OnDestroy()
        {
            if (Current == this) Current = null;
            // Leaving the scene (to the classes) leaves the hall on the server too; the sign-in is kept.
            if (entered && Token != null && !quitting) { var r = UnityWebRequest.PostWwwForm(Server.TrimEnd('/') + H + "/leave", ""); r.SetRequestHeader("Authorization", "Bearer " + Token); r.SendWebRequest(); }
            if (voice != null) voice.Stop();
        }

        // ---------- each frame ----------
        void Update()
        {
            if (!Typing && Input.GetKeyDown(KeyCode.Tab)) panel = true; else if (panel && Input.GetKeyDown(KeyCode.Tab)) panel = false;
            if (!entered) return;
            if (Time.time >= nextPoll) { nextPoll = Time.time + .4f; StartCoroutine(Poll()); }
            if (Time.time >= nextSocial) { nextSocial = Time.time + (panel ? 3f : 10f); StartCoroutine(Social()); }
            // Where the visitor is, at most about seven times a second and only when it changed.
            var f = visitor.Feet; float yaw = (visitor.Yaw % 360 + 360) % 360; string key = F(f.x) + "," + F(f.z) + "," + Mathf.Round(yaw);
            if (key != sent && Time.time >= nextMove && !busy)
            {
                sent = key; nextMove = Time.time + .15f;
                // Walking out past a lounge's white line stands you up: the server says so by answering with no circle.
                StartCoroutine(Call("POST", H + "/move", "{\"x\":" + F(f.x) + ",\"z\":" + F(f.z) + ",\"yaw\":" + F(yaw) + "}", t =>
                {
                    if (Seated && Regex.IsMatch(t, "\"circle\"\\s*:\\s*null")) { state.circle = null; visitor.SetSeated(false); }
                }, (c, w) => { }));
            }
            if (Typing || testing) return;
            int here = HallSound.LoungeAt(visitor.Feet + Vector3.up);
            if (Input.GetKeyDown(KeyCode.E) && here >= 0 && !Seated) StartCoroutine(Sit(Lounge[here]));
            if (Input.GetKeyDown(KeyCode.P)) { if (Seated) StartCoroutine(Meeting(!InMeeting)); else Say(here >= 0 ? "Sit down first (E), then P starts a private meeting." : "Private meetings happen at the lounges: walk inside a white line and press E to sit."); }
            if (Input.GetKeyDown(KeyCode.N) && voice != null) voice.ToggleMic();
        }
        public bool InMeeting { get { return Seated && state.circles.Any(c => c.id == state.circle && c.meeting); } }

        IEnumerator Poll()
        {
            yield return Call("GET", H, null, t => { if (entered) Apply(JsonUtility.FromJson<HallState>(t)); }, (code, why) =>
            {
                if (code == 409 || code == 403) { Say(why, 10); LeaveLocally(); } // removed from the hall (a ban, or the presence lapsed)
            });
            if (entered && voice != null) yield return voice.Exchange();
        }
        IEnumerator Social()
        {
            yield return Call("GET", "/v1/friends", null, t => friends = JsonUtility.FromJson<Friends>(t), (c, w) => { });
            int before = party.invites.Length;
            yield return Call("GET", "/v1/party", null, t => party = JsonUtility.FromJson<MyParty>(t), (c, w) => { });
            if (party.invites.Length > before && !panel) Say(party.invites[0].fromName + " invited you to a party. Tab to answer.", 10);
            int asks = friends.items.Count(x => x.state == "incoming"); if (asks > 0 && !panel && Time.frameCount % 2 == 0) Say(asks == 1 ? "A friend request is waiting. Tab to answer." : asks + " friend requests are waiting. Tab to answer.", 6);
        }

        IEnumerator Sit(string circle)
        {
            busy = true;
            yield return Call("POST", H + "/sit", "{\"circle\":" + Json(circle) + "}", t => { Apply(JsonUtility.FromJson<HallState>(t)); visitor.PlaceAt(new Vector3(state.me.x, 0, state.me.z), state.me.yaw); visitor.SetSeated(true); sent = ""; Debug.Log("HALL_NET_SAT " + circle + " at " + F(state.me.x) + "," + F(state.me.z)); });
            busy = false;
        }
        public IEnumerator StandUp()
        {
            if (!Seated) yield break;
            state.circle = null; visitor.SetSeated(false);
            yield return Call("POST", H + "/sit", "{\"circle\":null}", t => Apply(JsonUtility.FromJson<HallState>(t)), (c, w) => { });
        }
        IEnumerator Meeting(bool on)
        {
            yield return Call("POST", H + "/meeting", "{\"private\":" + (on ? "true" : "false") + "}", t =>
            {
                Apply(JsonUtility.FromJson<HallState>(t));
                Say(on ? "Private meeting: only the people at your table hear you, and you hear no one else. P to end it." : "The meeting is over; your table is part of the hall again.");
                Debug.Log("HALL_NET_MEETING " + (on ? "started" : "ended"));
            });
        }

        // ---------- what the server says ----------
        void Apply(HallState s)
        {
            if (s == null || s.me == null) return; state = s;
            if (string.IsNullOrEmpty(s.circle) && visitor.Seated) visitor.SetSeated(false);
            var meetings = new bool[Lounge.Length]; int mine = -1;
            for (int i = 0; i < Lounge.Length; i++) { var c = s.circles.FirstOrDefault(x => x.id == Lounge[i]); meetings[i] = c != null && c.meeting; if (meetings[i] && s.circle == Lounge[i]) mine = i; }
            HallSound.Meeting = mine; visitor.ShowRings(meetings, mine);
            var seen = new HashSet<string>();
            foreach (var p in s.people)
            {
                seen.Add(p.id);
                if (!people.TryGetValue(p.id, out var r)) { r = Remote.Make(p, Pick(p.id)); if (r == null) continue; people[p.id] = r; }
                r.Set(p);
            }
            foreach (var id in people.Keys.Where(k => !seen.Contains(k)).ToList()) { Destroy(people[id].root); people.Remove(id); if (voice != null) voice.HangUp(id, true); }
        }
        GameObject Pick(string id) { if (library.Count == 0) return null; int h = 0; foreach (char c in id) h = h * 31 + c; return library[(h & 0x7fffffff) % library.Count]; }
        public Transform HeadOf(string id) { return people.TryGetValue(id, out var r) ? r.head : null; }
        public HallPerson PersonOf(string id) { return state == null ? null : state.people.FirstOrDefault(p => p.id == id); }

        // ---------- the people panel ----------
        void OnGUI()
        {
            if (LobbyPreview.Shot && !testing) return;
            var chip = new GUIStyle(GUI.skin.box) { fontSize = 14, alignment = TextAnchor.MiddleLeft, padding = new RectOffset(12, 12, 6, 6) };
            string line = !entered ? "Offline  ·  Tab: go online" : OrgName + "  ·  hall " + state.instance + "  ·  " + (state.people.Length + 1) + (state.people.Length == 0 ? " person" : " people") + "  ·  " + (voice != null ? voice.Status : "") + "  ·  Tab: people";
            GUI.Box(new Rect(16, 16, Mathf.Min(760, 22 + line.Length * 7.6f), 32), line, chip);
            if (entered && state.observed) GUI.Box(new Rect(16, 52, 470, 28), "A staff observer is in this hall and can hear every conversation here.", chip);
            if (Time.time < noteUntil) GUI.Box(new Rect(Screen.width / 2 - 360, 70, 720, 40), note, new GUIStyle(chip) { alignment = TextAnchor.MiddleCenter, wordWrap = true });
            if (entered && !panel && !Typing)
            {
                int here = HallSound.LoungeAt(visitor.Feet + Vector3.up);
                if (here >= 0 && !Seated) Hint("A quiet lounge.  E to sit down" + (state.circles.Any(c => c.id == Lounge[here] && c.meeting) ? " (a private meeting is going on: its seats are closed)." : "."));
                else if (Seated) Hint(InMeeting ? "Private meeting: only the people at your table hear you, and you hear no one else.  P to end it,  walk to stand up." : "Seated at a lounge.  P starts a private meeting,  walk to stand up.");
            }
            if (!panel) return;
            GUILayout.BeginArea(new Rect(Screen.width - 470, 16, 454, Screen.height - 32), GUI.skin.box);
            if (!entered) SignInPanel(); else PeoplePanel();
            GUILayout.EndArea();
        }
        void Hint(string s) { GUI.Box(new Rect(Screen.width / 2 - 360, Screen.height - 74, 720, 52), s, new GUIStyle(GUI.skin.box) { fontSize = 16, wordWrap = true, padding = new RectOffset(14, 14, 10, 10) }); }

        void SignInPanel()
        {
            GUILayout.Label("Go online", new GUIStyle(GUI.skin.label) { fontSize = 20 });
            GUILayout.Label("Sign in with your Clareza online account to see and talk to the people in the hall. The same account works in the web lobby.", Wrap());
            GUILayout.Space(8);
            GUILayout.Label("Server"); Server = GUILayout.TextField(Server);
            GUILayout.Label("Username"); user = GUILayout.TextField(user);
            GUILayout.Label("Password"); pass = GUILayout.PasswordField(pass, '•');
            GUILayout.Space(8);
            GUI.enabled = !busy && user.Trim().Length > 0 && pass.Length > 0;
            if (GUILayout.Button(busy ? "Signing in…" : "Sign in and enter the hall", GUILayout.Height(34)) || (GUI.enabled && Event.current.isKey && Event.current.keyCode == KeyCode.Return)) StartCoroutine(SignIn());
            GUI.enabled = true;
            if (GUILayout.Button("Stay offline")) panel = false;
            if (GUILayout.Button("Back to classes")) BackToClasses();
            GUILayout.FlexibleSpace();
            GUILayout.Label("Offline you can still walk the hall; its visitors are scripted.", Wrap());
        }
        static GUIStyle Wrap() { return new GUIStyle(GUI.skin.label) { wordWrap = true }; }

        void PeoplePanel()
        {
            GUILayout.Label("Signed in as " + MyName + "  ·  " + OrgName, new GUIStyle(GUI.skin.label) { fontSize = 16 });
            GUILayout.BeginHorizontal();
            if (voice != null && GUILayout.Button(voice.MicOn ? "Mute microphone (N)" : "Turn microphone on (N)")) voice.ToggleMic();
            if (GUILayout.Button("Close (Tab)")) panel = false;
            GUILayout.EndHorizontal();
            scroll = GUILayout.BeginScrollView(scroll);
            GUILayout.Label("In the hall", new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold });
            if (state.people.Length == 0) GUILayout.Label("No one else is here yet.", Wrap());
            foreach (var p in state.people.OrderBy(x => x.distance))
            {
                GUILayout.BeginVertical(GUI.skin.box);
                GUILayout.Label(p.username + (p.friend ? "  (friend)" : "") + (p.observer ? "  (staff observer)" : "") + "  ·  " + Mathf.Round(p.distance) + " m" + (string.IsNullOrEmpty(p.circle) ? "" : "  ·  at a lounge"));
                GUILayout.Label(p.heardBy == "clear" ? (p.hear == "clear" ? "You can talk." : "They can hear you.") : p.hear == "clear" ? "You can hear them." : "Out of earshot.", Wrap());
                GUILayout.BeginHorizontal();
                if (!p.friend && !p.observer && GUILayout.Button("Add friend")) StartCoroutine(AddFriend(p.username));
                if (p.friend && party.party != null && party.party.members.All(m => m.id != p.id) && party.party.invited.All(m => m.id != p.id) && GUILayout.Button("Invite to party")) StartCoroutine(Do("POST", "/v1/parties/" + party.party.id + "/invite", "{\"userId\":" + Json(p.id) + "}", p.username + " is invited to your party."));
                if (!p.observer && GUILayout.Button("Block")) StartCoroutine(Do("POST", "/v1/users/" + p.id + "/block", "{}", p.username + " is blocked. You won't see or hear each other."));
                if (GUILayout.Button(reportFor == p.id ? "Cancel report" : "Report")) { reportFor = reportFor == p.id ? "" : p.id; reportWhy = ""; }
                GUILayout.EndHorizontal();
                if (reportFor == p.id)
                {
                    GUILayout.Label("What happened?"); reportWhy = GUILayout.TextField(reportWhy, 1000);
                    GUI.enabled = reportWhy.Trim().Length >= 3;
                    if (GUILayout.Button("Send report")) { StartCoroutine(Do("POST", "/v1/users/" + p.id + "/report", "{\"reason\":" + Json(reportWhy.Trim()) + "}", "Report sent. Staff will review it.")); reportFor = ""; }
                    GUI.enabled = true;
                }
                GUILayout.EndVertical();
            }
            GUILayout.Space(10);
            GUILayout.Label("Friends", new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold });
            foreach (var f in friends.items)
            {
                GUILayout.BeginHorizontal(GUI.skin.box);
                string where = f.state == "incoming" ? "wants to be friends" : f.state == "outgoing" ? "request sent" : f.where == null || f.where.place == "offline" ? "offline" : f.where.place == "hall" ? "in hall " + f.where.instance : "in class" + (string.IsNullOrEmpty(f.where.title) ? "" : ": " + f.where.title);
                GUILayout.Label(f.username + "  ·  " + where);
                if (f.state == "incoming") { if (GUILayout.Button("Accept", GUILayout.Width(70))) StartCoroutine(Do("POST", "/v1/friends/" + f.id + "/accept", "{}", "You and " + f.username + " are friends.")); if (GUILayout.Button("Decline", GUILayout.Width(70))) StartCoroutine(Do("POST", "/v1/friends/" + f.id + "/remove", "{}", null)); }
                if (f.state == "friend" && f.where != null && f.where.place == "hall" && f.where.instance != state.instance && GUILayout.Button("Join", GUILayout.Width(60))) StartCoroutine(JoinFriend(f));
                GUILayout.EndHorizontal();
            }
            GUILayout.BeginHorizontal(); friendName = GUILayout.TextField(friendName); GUI.enabled = friendName.Trim().Length >= 3; if (GUILayout.Button("Add by name", GUILayout.Width(110))) { StartCoroutine(AddFriend(friendName.Trim())); friendName = ""; } GUI.enabled = true; GUILayout.EndHorizontal();
            GUILayout.Space(10);
            GUILayout.Label("Party", new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold });
            foreach (var i in party.invites) { GUILayout.BeginHorizontal(GUI.skin.box); GUILayout.Label(i.fromName + " invited you"); if (GUILayout.Button("Join", GUILayout.Width(60))) StartCoroutine(Do("POST", "/v1/parties/" + i.id + "/accept", "{}", "You joined the party.")); if (GUILayout.Button("No", GUILayout.Width(50))) StartCoroutine(Do("POST", "/v1/parties/" + i.id + "/decline", "{}", null)); GUILayout.EndHorizontal(); }
            if (party.party == null) { if (GUILayout.Button("Start a party")) StartCoroutine(Do("POST", "/v1/parties", "{\"orgId\":" + Json(OrgId) + "}", "Party started. Invite friends from the list above.")); }
            else
            {
                foreach (var m in party.party.members) GUILayout.Label("  " + m.username + (m.leader ? "  (leader)" : ""));
                foreach (var m in party.party.invited) GUILayout.Label("  " + m.username + "  (invited)");
                GUILayout.BeginHorizontal();
                if (party.party.leaderId == MyId && GUILayout.Button("Gather the party here")) StartCoroutine(Do("POST", "/v1/parties/" + party.party.id + "/gather", "{}", "Your party has been asked to come to this hall."));
                if (GUILayout.Button("Leave party")) StartCoroutine(Do("POST", "/v1/parties/" + party.party.id + "/leave", "{}", "You left the party."));
                GUILayout.EndHorizontal();
            }
            GUILayout.EndScrollView();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Back to classes")) BackToClasses();
            if (GUILayout.Button("Go offline")) StartCoroutine(GoOffline());
            if (GUILayout.Button("Sign out")) StartCoroutine(SignOut());
            GUILayout.EndHorizontal();
        }
        IEnumerator Do(string method, string path, string body, string done) { yield return Call(method, path, body, t => { if (done != null) Say(done); }); yield return Social(); }
        IEnumerator AddFriend(string name) { yield return Call("POST", "/v1/friends/request", "{\"username\":" + Json(name) + "}", t => Say(t.Contains("\"friend\"") ? "You and " + name + " are friends." : "Friend request sent to " + name + ".")); yield return Social(); }
        IEnumerator JoinFriend(Friend f)
        {
            yield return Call("POST", "/v1/friends/" + f.id + "/join", "{}", t => { }, (c, w) => Say(w));
            LeaveLocally(); yield return Enter(f.id);
        }
        IEnumerator SignOut() { yield return GoOffline(); yield return Call("POST", "/v1/auth/logout", "{}", t => { }, (c, w) => { }); Token = null; panel = true; }
        public void BackToClasses() { StartCoroutine(Back()); }
        IEnumerator Back() { if (entered) yield return Call("POST", H + "/leave", "{}", t => { }, (c, w) => { }); entered = false; SceneManager.LoadScene("Auditorium"); }

        // ---------- the self-test (with a second person driven by Server/test/hall-unity.pc.js) ----------
        IEnumerator SelfTest()
        {
            yield return new WaitForSeconds(1f);
            yield return SignIn(); if (!entered) { Debug.Log("HALL_NET_TEST_FAILED sign-in"); Application.Quit(1); yield break; }
            voice.ToggleMic();
            float end = Time.time + 60; while (Time.time < end && state.people.Length == 0) yield return null;
            Debug.Log("HALL_NET_PEOPLE " + string.Join(",", state.people.Select(p => p.username + "@" + F(p.x) + "," + F(p.z))) + " avatars=" + people.Count);
            if (state.people.Length == 0) { Debug.Log("HALL_NET_TEST_FAILED nobody came"); Application.Quit(1); yield break; }
            var other = state.people[0];
            // Stand two metres in front of them, facing them.
            var at = new Vector3(other.x, 0, other.z - 2f); visitor.PlaceAt(at, 0); yield return new WaitForSeconds(2f);
            string dir = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(Application.dataPath), "Evidence"); System.IO.Directory.CreateDirectory(dir);
            ScreenCapture.CaptureScreenshot(System.IO.Path.Combine(dir, "hall-online-face-to-face.png"));
            var r = people[other.id]; Debug.Log("HALL_NET_AVATAR " + other.username + " shown=" + r.root.activeInHierarchy + " at=" + F(r.root.transform.position.x) + "," + F(r.root.transform.position.z) + " tag=" + r.tag.text.Replace("\n", " / "));
            end = Time.time + 40; float heard = 0; while (Time.time < end && (heard = voice.LevelFrom(other.id)) < .002f) yield return new WaitForSeconds(.5f);
            Debug.Log("HALL_NET_VOICE from=" + other.username + " level=" + heard.ToString("0.0000") + " connected=" + voice.Connected(other.id) + " " + voice.Status);
            yield return new WaitForSeconds(4f); // the other side measures what it hears from us
            // A walk past them, so they see the walk; then to the left lounge, sit, and start a private meeting.
            visitor.PlaceAt(new Vector3(-6.2f + 2.4f, 0, -7.5f), -90); yield return new WaitForSeconds(1f);
            yield return Sit("lounge-left"); yield return new WaitForSeconds(1f);
            yield return Meeting(true); yield return new WaitForSeconds(2f);
            visitor.SetThird(true); yield return new WaitForSeconds(1f); ScreenCapture.CaptureScreenshot(System.IO.Path.Combine(dir, "hall-online-private-meeting.png")); yield return new WaitForSeconds(3f); visitor.SetThird(false);
            Debug.Log("HALL_NET_IN_MEETING hear=" + PersonOf(other.id)?.hear + " heardBy=" + PersonOf(other.id)?.heardBy + " connected=" + voice.Connected(other.id) + " level=" + voice.LevelFrom(other.id).ToString("0.0000"));
            yield return new WaitForSeconds(4f);
            yield return Meeting(false); yield return StandUp();
            yield return GoOffline();
            Debug.Log("HALL_NET_TEST_DONE"); yield return new WaitForSeconds(.5f); Application.Quit(0);
        }

        // ---------- one other person ----------
        public class Remote
        {
            public GameObject root; public Transform head; public TextMesh tag; Animation anim; Vector3 target; float targetYaw; bool sitting; string playing;
            public static Remote Make(HallPerson p, GameObject template)
            {
                if (template == null) return null;
                var r = new Remote { root = new GameObject("Person " + p.username) };
                var body = UnityEngine.Object.Instantiate(template, r.root.transform); body.transform.localPosition = template.transform.position; body.transform.localRotation = template.transform.rotation; body.transform.localScale = template.transform.lossyScale;
                body.SetActive(true); r.anim = body.GetComponentInChildren<Animation>();
                r.head = new GameObject("Head").transform; r.head.SetParent(r.root.transform, false); r.head.localPosition = Vector3.up * 1.6f;
                var t = new GameObject("Name").AddComponent<TextMesh>(); t.transform.SetParent(r.root.transform, false); t.transform.localPosition = Vector3.up * 1.97f;
                t.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf"); t.GetComponent<MeshRenderer>().sharedMaterial = t.font.material;
                t.fontSize = 48; t.characterSize = .012f; t.anchor = TextAnchor.LowerCenter; t.alignment = TextAlignment.Center; t.color = new Color(1f, .96f, .88f);
                r.tag = t; r.root.transform.position = new Vector3(p.x, 0, p.z); r.root.transform.rotation = Quaternion.Euler(0, p.yaw, 0);
                r.root.AddComponent<RemoteMotion>().r = r;
                return r;
            }
            public void Set(HallPerson p)
            {
                target = new Vector3(p.x, 0, p.z); targetYaw = p.yaw; sitting = !string.IsNullOrEmpty(p.circle);
                tag.text = p.username + (p.observer ? "\n(staff observer)" : p.friend ? "\n(friend)" : "");
            }
            public void Tick(float dt)
            {
                var t = root.transform; var d = target - t.position; d.y = 0;
                if (d.magnitude > 5f) t.position = target; // a jump (they followed someone, or sat down across the room)
                else t.position = Vector3.MoveTowards(t.position, target, Mathf.Max(1.6f, d.magnitude * 3f) * dt);
                bool moving = d.magnitude > .06f;
                float face = moving && d.magnitude > .3f ? Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg : targetYaw;
                t.rotation = Quaternion.RotateTowards(t.rotation, Quaternion.Euler(0, face, 0), 360f * dt);
                Play(moving ? "walk" : sitting ? "sit" : "idle");
                var cam = Camera.main; if (cam != null)
                {
                    tag.transform.rotation = Quaternion.LookRotation(tag.transform.position - cam.transform.position);
                    tag.gameObject.SetActive(Vector3.Distance(cam.transform.position, t.position) < 20f);
                }
            }
            void Play(string clip)
            {
                if (anim == null || playing == clip || anim.GetClip(clip) == null) return;
                playing = clip; anim.CrossFade(clip, .25f);
            }
        }
        class RemoteMotion : MonoBehaviour { public Remote r; void Update() { r.Tick(Time.deltaTime); } }
    }
}
