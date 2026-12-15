"""Acoustic model of the Clareza entrance hall, from the dimensions in LobbyBuilder.cs."""
import math
# --- geometry (metres) ---
W_out, L, nave_half, spring, rise, gallery = 32.0, 32.0, 10.0, 10.0, 4.0, 5.0
aisle_w = (W_out/2 - nave_half)                       # 6 m each side
vault_area = math.pi*nave_half*rise/2                  # half-ellipse cross-section
V = (2*nave_half*spring + vault_area)*L + 2*aisle_w*spring*L
a, b = nave_half, rise; P = math.pi*(3*(a+b)-math.sqrt((3*a+b)*(a+3*b)))  # Ramanujan ellipse perimeter
vault_surf = P/2*L
# surfaces: (name, area m2, absorption coefficients at 125,250,500,1k,2k,4k)
STONE   = (.01,.01,.01,.02,.02,.02)   # polished marble / stone
PLASTER = (.02,.02,.03,.04,.04,.03)   # plaster on masonry (vault)
GLASS   = (.18,.06,.04,.03,.02,.02)   # large panes, heavy glass
OPEN    = (1,1,1,1,1,1)               # openings into the corridor and shops (sound leaves)
PERSON  = (.15,.25,.40,.45,.45,.45)   # standing person, m2 sabins each
SOFA    = (.3,.5,.7,.8,.8,.8)         # upholstered seat, sabins each
windows_up = 2*4*(4.4*1.5 + math.pi*2.2**2/2)            # 4 arched windows a side, upper level
shop_glass = 4*7*4.2                                     # left side, ground level (3 bays used = 3*7*4.2; keep 4 for frames)
portal = 16*3.4                                          # the classrooms entrance, open
lunette = 2*vault_area
floor = W_out*L
walls_side = 2*(L*spring) - windows_up - shop_glass - portal
walls_end = 2*(W_out*spring) + lunette*0.5               # the far lunette is glass, the near one plaster
gallery_surf = 2*2*aisle_w*L                              # gallery floor top and underside
surfaces = [("floor (marble)", floor, STONE), ("gallery floors, both faces", gallery_surf, STONE), ("side walls", walls_side, STONE),
            ("end walls", walls_end, STONE), ("vault (plaster)", vault_surf, PLASTER), ("aisle ceilings", 2*aisle_w*L, PLASTER),
            ("upper windows", windows_up, GLASS), ("shop glass", shop_glass, GLASS), ("far lunette glass", lunette*0.5, GLASS),
            ("classrooms entrance (open)", portal, OPEN)]
S = sum(s[1] for s in surfaces)
bands = [125,250,500,1000,2000,4000]
air_m = [0, 0, .0006, .001, .0025, .0075]   # air attenuation, Np/m (20 C, 50% RH)
def rt(people, seats):
    out = []
    for i,f in enumerate(bands):
        A = sum(ar*c[i] for _,ar,c in surfaces) + people*PERSON[i] + seats*SOFA[i]
        abar = A/S
        T_eyring = 0.161*V/(-S*math.log(1-abar) + 4*air_m[i]*V)
        out.append((f, A, T_eyring))
    return out
print("Volume %.0f m3, surface %.0f m2" % (V, S))
for people in (6, 24):
    r = rt(people, 10)
    print("RT60 with %2d people: " % people + "  ".join("%dHz %.1fs" % (f, T) for f, A, T in r))
mid = rt(24, 10)
T_mid = (mid[2][2]+mid[3][2])/2
A_mid = (mid[2][1]+mid[3][1])/2
print("Mid RT60 (500-1k) with 24 people: %.1f s" % T_mid)
# Target: an entrance hall where people talk. Guidance for atria and lobbies: 1.5-2.5 s at mid frequencies.
T_target = 2.0
A_needed = 0.161*V/T_target
print("To reach %.1f s the hall needs about %.0f m2 sabins of absorption (it has %.0f): %.0f m2 more" % (T_target, A_needed, A_mid, A_needed-A_mid))
# Critical distance (where a talker's direct sound equals the room's reverberation), voice directivity Q=2.
for T in (T_mid, T_target):
    rc = 0.057*math.sqrt(2*V/T)
    print("RT %.1f s: critical distance %.1f m" % (T, rc))
# Levels (dB SPL). A normal voice: 60 dB at 1 m. Reverberant level of a source: Lp = Lw + 10log(4/R), R = S*abar/(1-abar).
def room_const(T):
    A = 0.161*V/T; abar = A/S; return S*abar/(1-abar)
R = room_const(T_target)
Lw_voice = 60 + 20*math.log10(1) + 11 - 3   # Lw = Lp(1m) + 11 - 10log(Q=2)
Lrev_voice = Lw_voice + 10*math.log10(4/R)
print("One talker's reverberation, anywhere in the hall at %.1f s: %.1f dB (direct at 1 m: 60)" % (T_target, Lrev_voice))
bg = 42
print("Room tone target: %d dB(A) (a calm, grand hall; NC-35 to NC-40)" % bg)
for d in (1, 2, 4, 6, 10, 14, 18, 24):
    direct = 60 - 20*math.log10(d)
    total_voice = 10*math.log10(10**(direct/10) + 10**(Lrev_voice/10))
    snr = total_voice - bg
    print("  voice at %2d m: direct %.0f dB, with room %.0f dB, above the room tone by %+.0f dB" % (d, direct, total_voice, snr))
# Waterfall: a 9 m wide, 5 m tall sheet into a basin. Target 62 dB at 2 m: present, masks speech near it, not tiring.
wf_1m = 66
for d in (2, 5, 10, 15, 28):
    # within width/pi the sheet behaves as a line (-3 dB per doubling), beyond as a point (-6 dB)
    lim = 9/math.pi
    direct = wf_1m - (10*math.log10(d) if d <= lim else 10*math.log10(lim) + 20*math.log10(d/lim))
    Lw_wf = wf_1m + 11
    rev = Lw_wf + 10*math.log10(4/R)
    print("  waterfall at %2d m: direct %.0f, reverberant %.0f, total %.0f dB" % (d, direct, rev, 10*math.log10(10**(direct/10)+10**(rev/10))))
# Diffraction loss behind a 1.2 m square pier (Maekawa, barrier approximation, talker and listener 5 m apart, pier midway)
for f in (250, 500, 1000, 2000, 4000):
    lam = 343/f
    # path difference around the pier edge: going 0.6 m sideways at the midpoint of a 5 m path
    delta = 2*(math.hypot(2.5, 0.6) - 2.5)
    N = 2*delta/lam
    IL = 10*math.log10(3 + 20*N) if N > 0 else 0
    print("  behind a pier at %4d Hz: about %.0f dB quieter" % (f, IL))
# A wall or floor slab: 300 mm stone ~ 50 dB transmission loss; sound arrives instead around it (openings, the open nave).
