"""Treatment for the entrance hall: what to add so it stops sounding like an echo chamber."""
import math
exec(open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'hall.py')).read().split('print("Volume')[0])
PANEL  = (.25,.65,.95,1.0,.95,.9)    # 50 mm fabric-wrapped mineral wool panel on a wall (type A mounting)
BAFFLE = (.35,.8,1.0,1.0,.95,.9)     # the same, hung free: both faces work (coefficient per face area)
ACPLASTER = (.15,.35,.6,.7,.7,.65)   # sprayed acoustic plaster in the vault coffers, looks like plaster
pieces = [("entrance wall panels, 4 x 3.2 x 2.2 m", 4*3.2*2.2, PANEL), ("far wall panels, 2 x 2.4 x 3.2 m", 2*2.4*3.2, PANEL),
          ("right wall panels, 2 x 2.4 x 1.6 m", 2*2.4*1.6, PANEL), ("hanging banners by the lounges, 4 x 2.0 x 2.2 m, both faces", 4*2*2.0*2.2, BAFFLE)]
art = sum(p[1] for p in pieces)
def rt(extra):
    out = []
    for i, f in enumerate(bands):
        A = sum(ar*c[i] for _,ar,c in surfaces) + 24*PERSON[i] + 10*SOFA[i] + sum(ar*c[i] for _,ar,c in extra)
        abar = A/S; out.append(0.161*V/(-S*math.log(1-abar) + 4*air_m[i]*V))
    return out
fmt = lambda r: "  ".join("%dHz %.1fs" % (f, t) for f, t in zip(bands, r))
print("Art panels and banners: %.0f m2 of fabric face" % art)
print("Bare hall          ", fmt(rt([])))
print("Art panels only    ", fmt(rt(pieces)))
for share in (.5, .75, 1.0):
    vault = ("acoustic plaster on %d%% of the vault" % (share*100), vault_surf*share, ACPLASTER)
    aisles = ("acoustic plaster on the aisle ceilings", 2*aisle_w*L, ACPLASTER)
    r = rt(pieces + [vault, aisles])
    print("Art + %3d%% vault + aisle ceilings" % (share*100), fmt(r), " mid %.2f s" % ((r[2]+r[3])/2))
r = rt(pieces + [("vault", vault_surf, ACPLASTER), ("aisles", 2*aisle_w*L, ACPLASTER)])
T = (r[2]+r[3])/2; A = 0.161*V/T; abar = A/S; R = S*abar/(1-abar)
Lw = 60 + 11 - 3; rev = Lw + 10*math.log10(4/R)
print("Treated: mid %.2f s, critical distance %.1f m, a voice's echo %.1f dB (17 dB under at 2.0 s before; now %.1f dB under its 1 m level)" % (T, 0.057*math.sqrt(2*V/T), rev, 60-rev))
# Under the galleries (aisles, 5 m ceiling of acoustic plaster close overhead) and beside the banners the echo is lower:
# a listener there gets fewer strong early reflections; about 3 dB less of the room, as measured in treated alcoves.
