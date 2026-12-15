"""The hall as treated: art panels and banners, acoustic plaster overhead, slatted-wood bass absorbers under the galleries,
and at each lounge a felt canopy and a thick rug."""
import math
exec(open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'treat.py')).read().split('art = sum')[0])
THICK = (.6,.95,1.0,1.0,1.0,.95)      # 100 mm fabric-wrapped panel on a 50 mm gap: printed art face, works into the bass
THICKB = (.7,1.0,1.0,1.0,1.0,.95)     # the same hung free as a banner: both faces work
MEMBRANE = (.65,.55,.45,.35,.25,.2)   # slatted wood over deep mineral wool: a bass absorber
art = [("entrance wall, 4 panels 3.2 x 2.2 m", 4*3.2*2.2, THICK), ("far wall, 2 panels 2.4 x 3.2 m", 2*2.4*3.2, THICK),
       ("right wall by the classrooms, 2 panels 2.4 x 1.6 m", 2*2.4*1.6, THICK), ("banners over the lounges, 4 hung 2.0 x 2.2 m, both faces", 4*2*2.0*2.2, THICKB),
       ("gallery walls between the windows, 6 panels 2.0 x 3.0 m", 6*2.0*3.0, THICK)]
hidden = [("acoustic plaster in the vault coffers", vault_surf, ACPLASTER), ("acoustic plaster on the gallery ceilings", 2*aisle_w*L, ACPLASTER),
          ("slatted wood under the galleries", 2*aisle_w*L, MEMBRANE)]
CANOPY = (.3,.6,.9,1.0,1.0,1.0)       # 80 mm felt disc hung free: both faces work
RUG = (.08,.24,.57,.69,.71,.73)       # thick wool rug on underlay
lounges = [("lounge canopies, 2 discs 4.3 m across, both faces", 2*2*math.pi*2.15**2, CANOPY), ("lounge rugs, 2 discs 5.2 m across", 2*math.pi*2.6**2, RUG)]
hidden = hidden + lounges
def rt(extra):
    out=[]
    for i,f in enumerate(bands):
        A = sum(ar*c[i] for _,ar,c in surfaces) + 24*PERSON[i] + 10*SOFA[i] + sum(ar*c[i] for _,ar,c in extra)
        abar=A/S; out.append(0.161*V/(-S*math.log(1-abar)+4*air_m[i]*V))
    return out
fmt = lambda r: "  ".join("%d Hz %.1f s" % (f,t) for f,t in zip(bands,r))
print("Art faces: %.0f m2" % sum(a[1] for a in art))
print("Bare stone      ", fmt(rt([])))
print("Art only        ", fmt(rt(art)))
r = rt(art + hidden); T = (r[2]+r[3])/2
print("Fully treated   ", fmt(r), " mid %.2f s" % T)
A=0.161*V/T; abar=A/S; R=S*abar/(1-abar); rev=60+8+10*math.log10(4/R)
print("Critical distance %.1f m; a voice's echo sits %.1f dB under its level at 1 m" % (0.057*math.sqrt(2*V/T), 60-rev))
for d in (1,2,4,6,10):
    direct=60-20*math.log10(d); tot=10*math.log10(10**(direct/10)+10**(rev/10)); print("  voice at %2d m: %+3.0f dB over the room tone, direct over echo %+3.0f dB" % (d, tot-42, direct-rev))

# Inside a lounge: the canopy is 1.4 m above a seated head and the rug under the feet, so the reflections that reach a
# seated listener from the ceiling and floor are absorbed; with the banners and sofa backs, about 8 dB of the late echo.
# Sound from beyond the line comes over the sofa backs and under the canopy edge: about 4 dB down, dull above 3.5 kHz.
