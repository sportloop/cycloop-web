import math, random
W,H=1400,1000
KM=30.0
def smooth(pts, closed=False):
    n=len(pts)
    if n<3: return "M"+" L".join(f"{x:.1f},{y:.1f}" for x,y in pts)
    P=pts if closed else [pts[0]]+pts+[pts[-1]]
    d=f"M{P[1 if not closed else 0][0]:.1f},{P[1 if not closed else 0][1]:.1f}"
    rng=range(n) if closed else range(1,n)
    for i in rng:
        if closed: p0,p1,p2,p3=P[i-1],P[i],P[(i+1)%n],P[(i+2)%n]
        else: p0,p1,p2,p3=P[i-1],P[i],P[i+1],P[min(i+2,len(P)-1)]
        c1=(p1[0]+(p2[0]-p0[0])/6,p1[1]+(p2[1]-p0[1])/6); c2=(p2[0]-(p3[0]-p1[0])/6,p2[1]-(p3[1]-p1[1])/6)
        d+=f" C{c1[0]:.1f},{c1[1]:.1f} {c2[0]:.1f},{c2[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}"
    return d+("Z" if closed else "")
def plen(pts): return sum(math.dist(a,b) for a,b in zip(pts,pts[1:]))
def blob(cx,cy,rx,ry,seed,rough=0.12,n=48):
    r=random.Random(seed); ph=[r.uniform(0,6.28) for _ in range(4)]
    pts=[]
    for i in range(n):
        a=2*math.pi*i/n; k=1+sum(rough*(0.6**j)*math.sin((2,3,5,7)[j]*a+ph[j]) for j in range(4))
        pts.append((cx+rx*k*math.cos(a),cy+ry*k*math.sin(a)))
    return pts
def grow(pts,cx,cy,d):
    out=[]
    for x,y in pts:
        dx,dy=x-cx,y-cy; L=math.hypot(dx,dy) or 1
        out.append((x+dx/L*d,y+dy/L*d))
    return out

out=[];A=out.append
A(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="ui-rounded, \'SF Pro Rounded\', system-ui, sans-serif">')
A('''<defs>
<radialGradient id="sea" cx="45%" cy="45%" r="80%"><stop offset="0" stop-color="#5cc4e0"/><stop offset="1" stop-color="#2a7fb5"/></radialGradient>
<radialGradient id="volc" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#4a3c3a"/><stop offset=".45" stop-color="#7a6a5e"/><stop offset=".8" stop-color="#6c9a52" stop-opacity=".9"/><stop offset="1" stop-color="#8ccf5e" stop-opacity="0"/></radialGradient>
<pattern id="waves" width="60" height="30" patternUnits="userSpaceOnUse"><path d="M0 15 q7.5 -6 15 0 t15 0" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="1.5"/></pattern>
<filter id="sh" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#0b3a5a" flood-opacity=".35"/></filter>
</defs>''')
A(f'<rect width="{W}" height="{H}" fill="url(#sea)"/><rect width="{W}" height="{H}" fill="url(#waves)"/>')

def land(pts,cx,cy,fill):
    A(f'<path d="{smooth(grow(pts,cx,cy,16),True)}" fill="#8fe0e8" opacity=".55"/>')
    A(f'<path d="{smooth(pts,True)}" fill="#f3e2a9" filter="url(#sh)"/>')
    A(f'<path d="{smooth(grow(pts,cx,cy,-6),True)}" fill="{fill}"/>')

# ---------- land ----------
MAIN=[(400,400),(425,330),(445,250),(480,170),(545,115),(625,95),(705,110),(775,160),(810,240),(815,320),
      (870,370),(925,420),(955,490),(945,560),(905,615),(845,660),(790,695),(700,735),(600,752),(520,748),
      (450,735),(395,712),(362,670),(354,600),(352,520),(356,450)]
land(MAIN,640,450,"#8ccf5e")
# beach strip along the west strand
A('<path d="M356,420 L352,690 L376,690 L380,420Z" fill="#f3e2a9"/>')
HP=blob(330,215,88,92,23,0.1)
land(HP,330,215,"#4f9a52")
CY=blob(505,830,62,50,3,0.12)
land(CY,505,830,"#8ccf5e")
SP=[(842,742,24),(898,752,22),(948,722,24),(982,672,22)]
for i,(x,y,r) in enumerate(SP): land(blob(x,y,r,r*0.85,60+i,0.18),x,y,"#9fbf7a")
# volcano shading
A('<ellipse cx="625" cy="230" rx="170" ry="140" fill="url(#volc)"/>')
for r in (55,95,135):
    A(f'<path d="{smooth(blob(625,228,r,r*0.82,31,0.05),True)}" fill="none" stroke="#3d2f2b" stroke-opacity=".22" stroke-width="1.5"/>')
A('<ellipse cx="625" cy="222" rx="18" ry="13" fill="#3a2a26"/><ellipse cx="625" cy="221" rx="10" ry="6" fill="#ff7a3d"/>')
# city
rr=random.Random(5)
for i in range(7):
    for j in range(6):
        x=835+i*14; y=455+j*14
        if (x-880)**2+(y-500)**2<48**2 and rr.random()<.85: A(f'<rect x="{x}" y="{y}" width="11" height="11" rx="2" fill="#a29fae"/>')
A('<ellipse cx="925" cy="545" rx="17" ry="11" fill="#e6e1d6" stroke="#6b6b78" stroke-width="2"/>')
# hollowpine lakes + trees
A('<ellipse cx="300" cy="185" rx="26" ry="15" fill="#4fb3d9"/><ellipse cx="350" cy="250" rx="13" ry="9" fill="#4fb3d9"/>')
for _ in range(60):
    a=rr.uniform(0,6.28); d=rr.uniform(0,72); x=330+math.cos(a)*d; y=215+math.sin(a)*d
    if (x-300)**2/32**2+(y-185)**2/21**2<1 or (x-350)**2/18**2+(y-250)**2/14**2<1: continue
    A(f'<path d="M{x:.0f},{y-7:.0f} l5,10 h-10z" fill="#2f6e3a"/>')
# grand: river, fields, vineyards, castle
A(f'<path d="{smooth([(600,345),(570,420),(520,470),(500,560),(530,640),(560,735)])}" fill="none" stroke="#4fb3d9" stroke-width="6" stroke-linecap="round"/>')
for x,y,c in [(430,520,"#f2c84b"),(455,470,"#c9a0dc"),(610,560,"#e8b04b"),(700,450,"#b5d66b"),(640,650,"#f2c84b"),(740,560,"#c9a0dc")]:
    A(f'<rect x="{x}" y="{y}" width="34" height="22" rx="3" fill="{c}" opacity=".75" transform="rotate(-12 {x} {y})"/>')
for i in range(6): A(f'<line x1="{690+i*8}" y1="600" x2="{690+i*8}" y2="650" stroke="#6a3f73" stroke-width="3" stroke-opacity=".5"/>')
A('<g transform="translate(560,600)"><circle r="15" fill="#a8cf7c"/><rect x="-9" y="-13" width="18" height="11" fill="#b9a89a"/><rect x="-11" y="-17" width="5" height="6" fill="#b9a89a"/><rect x="6" y="-17" width="5" height="6" fill="#b9a89a"/></g>')
# strand windmills, lighthouse
for yy in (450,520,600): A(f'<g transform="translate(340,{yy})"><line y2="10" stroke="#555" stroke-width="2"/><path d="M0,0 l0,-9 M0,0 l8,4 M0,0 l-8,4" stroke="#fff" stroke-width="2"/></g>')
A('<g transform="translate(985,650)"><path d="M-4,10 L-2,-10 h4 L4,10z" fill="#fff" stroke="#d64545" stroke-width="1.5"/><circle cy="-12" r="3" fill="#ffd34a"/></g>')

# ---------- road graph ----------
N={'A':(372,425),'B':(372,692),'C':(470,800),'D':(540,728),'E':(790,688),'V':(585,392),'G':(800,330),
   'F':(870,512),'P1':(842,742),'P2':(898,752),'P3':(948,722),'P4':(982,672),'S':(625,222),
   'Wf':(458,245),'H2':(392,228),'H':(332,300)}
def loopat(cx,cy,rx,ry,seed,start):
    pts=blob(cx,cy,rx,ry,seed,0.12,24)
    i=min(range(len(pts)),key=lambda k:math.dist(pts[k],start))
    pts=pts[i:]+pts[:i]
    return [start]+pts+[start]
CLIMB=[N['V'],(640,372),(720,350),(760,318),(705,300),(752,282),(700,262),(745,244),
       (735,190),(700,150),(640,135),(580,142),(545,170),(585,180),(550,198),(590,212),N['S']]
E_=[
 # (a,b,kind,points,label)
 ('A','B','strand',[N['A'],N['B']],'Saltwind Strand'),
 ('A','B','road',[N['A'],(420,480),(432,560),(410,640),N['B']],'dune road'),
 ('B','C','causeway',[N['B'],(410,770),N['C']],'causeway'),
 ('C','C','road',loopat(510,834,40,30,8,N['C']),'Cycloop Island loop'),
 ('C','D','wood',[N['C'],(530,790),(548,768),N['D']],'lagoon bridge'),
 ('B','D','road',[N['B'],(440,725),N['D']],''),
 ('D','E','road',[N['D'],(620,738),(700,722),N['E']],''),
 ('V','D','road',[N['V'],(560,440),(530,500),(520,580),(548,660),N['D']],'river valley'),
 ('V','A','road',[N['V'],(520,380),(450,395),N['A']],''),
 ('V','G','road',[N['V'],(680,395),(760,375),N['G']],''),
 ('G','F','road',[N['G'],(840,390),(860,450),N['F']],''),
 ('F','F','crit',loopat(880,500,36,28,12,N['F']),'crit'),
 ('F','P4','stone',[N['F'],(930,580),(965,630),N['P4']],''),
 ('P4','P3','wood',[N['P4'],N['P3']],''),('P3','P2','wood',[N['P3'],N['P2']],''),
 ('P2','P1','wood',[N['P2'],N['P1']],''),('P1','E','stone',[N['P1'],N['E']],''),
 ('V','S','climb',CLIMB,'Ashcrown climb'),
 ('S','Wf','back',[N['S'],(580,250),(540,232),(505,262),N['Wf']],'back road'),
 ('Wf','H2','stone',[N['Wf'],N['H2']],''),
 ('H2','H2','gravel',loopat(318,205,62,58,99,N['H2']),'gravel'),
 ('H2','H','road',[N['H2'],(365,270),N['H']],''),
 ('H','A','suspension',[N['H'],N['A']],''),
]
# Euler check
deg={k:0 for k in N}
for a,b,*_ in E_: deg[a]+=1; deg[b]+=1
odd=[k for k,v in deg.items() if v%2]
total=sum(plen(p) for *_,p,_ in E_)/KM
print("odd:",odd,"total km:",round(total,1))
for a,b,k,p,_ in E_:
    if k in('suspension','stone','wood','causeway'): print(a,b,k,round(plen(p)/KM,2))

STY={'road':('#ffffff',4),'strand':('#3a7bd5',5),'climb':('#e85d3a',4.5),'back':('#e85d3a',3),
     'crit':('#f04fa0',4.5),'gravel':('#c98b4a',4)}
# draw: casings first
for a,b,k,p,_ in E_:
    d=smooth(p) if k not in('suspension','stone','wood') else "M"+" L".join(f"{x},{y}" for x,y in p)
    if k=='causeway':
        A(f'<path d="{d}" fill="none" stroke="#d9c99a" stroke-width="15" stroke-linecap="round"/>')
    if k in STY or k=='causeway':
        A(f'<path d="{d}" fill="none" stroke="#2c3440" stroke-opacity=".55" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>')
for a,b,k,p,_ in E_:
    d=smooth(p) if k not in('suspension','stone','wood') else "M"+" L".join(f"{x},{y}" for x,y in p)
    if k in STY:
        c,w=STY[k]; da=' stroke-dasharray="7 5"' if k in('gravel','back') else ''
        A(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"{da}/>')
    elif k=='causeway':
        A(f'<path d="{d}" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>')
    elif k=='suspension':
        (x1,y1),(x2,y2)=p
        A(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#d64545" stroke-width="9" stroke-linecap="round"/><line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#2c3440" stroke-width="3"/>')
        for t in (0.25,0.75):
            x=x1+(x2-x1)*t;y=y1+(y2-y1)*t; A(f'<rect x="{x-5}" y="{y-13}" width="10" height="26" rx="2" fill="#b83232" transform="rotate(-35 {x} {y})"/>')
    elif k=='stone':
        A(f'<path d="{d}" fill="none" stroke="#8d8f98" stroke-width="8" stroke-linecap="round"/><path d="{d}" fill="none" stroke="#fff" stroke-width="3"/>')
    elif k=='wood':
        A(f'<path d="{d}" fill="none" stroke="#8a5a34" stroke-width="7" stroke-linecap="round"/><path d="{d}" fill="none" stroke="#d9a066" stroke-width="3" stroke-dasharray="2 2"/>')
# junctions
for k,(x,y) in N.items():
    if k.startswith('P') : continue
    A(f'<circle cx="{x}" cy="{y}" r="5.5" fill="#fff" stroke="#123047" stroke-width="2.5"/>')
A(f'<g transform="translate({N["S"][0]+14},{N["S"][1]-14})"><path d="M0,10 V-6 l12,4 l-12,4" fill="#fff" stroke="#123047" stroke-width="1.5"/></g>')

# ---------- labels ----------
def label(x,y,name,sub,anchor="middle",big=22,rot=0):
    A(f'<g text-anchor="{anchor}" transform="rotate({rot} {x} {y})"><text x="{x}" y="{y}" font-size="{big}" font-weight="800" fill="#123047" stroke="#fff" stroke-width="5" paint-order="stroke">{name}</text>')
    for i,s in enumerate(sub): A(f'<text x="{x}" y="{y+19+i*16}" font-size="13.5" font-weight="600" fill="#1e4a66" stroke="#fff" stroke-width="3.5" paint-order="stroke">{s}</text>')
    A('</g>')
def tag(x,y,t,rot=0,size=12):
    A(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="700" fill="#0d2b40" text-anchor="middle" stroke="#fff" stroke-opacity=".7" stroke-width="3" paint-order="stroke" transform="rotate({rot} {x} {y})">{t}</text>')
label(625,62,"MOUNT ASHCROWN",["volcano · 1,450 m · hairpins + flank traverses"])
label(140,95,"HOLLOWPINE",["forest · lakes · gravel hub"],"start")
label(660,500,"GRAND CYCLOOP",["mainland · farms · river valley","vineyards · castle hill"],big=26)
label(1010,445,"PORT CADENCE",["mainland city · crit circuits · stadium"],"start")
label(505,915,"CYCLOOP ISLAND",["today's island · starter loops"],big=19)
label(1030,790,"THE SPOKES",["islets · wooden bridges 100–300 m"],"start",19)
label(318,560,"SALTWIND STRAND",["9 km dead-straight beach road · TT"],big=17,rot=-90)
tag(392,330,"suspension bridge",65,13)
tag(425,226,"stone bridge",-12)
tag(410,800,"causeway",52)
tag(578,790,"wooden bridge",0,11)
tag(905,600,"stone bridge",55,11)
tag(810,722,"stone",30,11)
# legend
lx,ly=1085,90
A(f'<g transform="translate({lx},{ly})"><rect x="-16" y="-30" width="300" height="330" rx="14" fill="#fff" fill-opacity=".9"/>')
A('<text x="0" y="0" font-size="16" font-weight="800" fill="#123047">Roads</text>')
items=[("#ffffff","","road"),("#e85d3a","","mountain climb"),("#e85d3a","7 5","volcano back road"),("#c98b4a","7 5","gravel"),("#f04fa0","","crit circuit"),("#3a7bd5","","beach straight (TT)")]
for i,(c,da,t) in enumerate(items):
    y=24+i*22
    A(f'<line x1="0" y1="{y}" x2="40" y2="{y}" stroke="#2c3440" stroke-opacity=".55" stroke-width="7.5" stroke-linecap="round"/><line x1="0" y1="{y}" x2="40" y2="{y}" stroke="{c}" stroke-width="4" stroke-dasharray="{da}"/><text x="54" y="{y+5}" font-size="13" fill="#123047">{t}</text>')
y=24+6*22+16
A(f'<text x="0" y="{y}" font-size="16" font-weight="800" fill="#123047">Crossings (longest → shortest)</text>')
cr=[('<line x1="0" y1="0" x2="40" y2="0" stroke="#d64545" stroke-width="9" stroke-linecap="round"/><line x1="0" y1="0" x2="40" y2="0" stroke="#2c3440" stroke-width="3"/>',"suspension bridge · ~3.4 km"),
    ('<line x1="0" y1="0" x2="40" y2="0" stroke="#d9c99a" stroke-width="15" stroke-linecap="round"/><line x1="0" y1="0" x2="40" y2="0" stroke="#fff" stroke-width="3.5"/>',"causeway · ~2.5 km, shallow"),
    ('<line x1="0" y1="0" x2="40" y2="0" stroke="#8d8f98" stroke-width="8" stroke-linecap="round"/><line x1="0" y1="0" x2="40" y2="0" stroke="#fff" stroke-width="3"/>',"stone arch · 0.4–1.5 km"),
    ('<line x1="0" y1="0" x2="40" y2="0" stroke="#8a5a34" stroke-width="7" stroke-linecap="round"/><line x1="0" y1="0" x2="40" y2="0" stroke="#d9a066" stroke-width="3" stroke-dasharray="2 2"/>',"wooden · 100–400 m")]
for i,(g,t) in enumerate(cr):
    yy=y+26+i*24
    A(f'<g transform="translate(0,{yy})">{g}</g><text x="54" y="{yy+5}" font-size="13" fill="#123047">{t}</text>')
yy=y+26+4*24
A(f'<circle cx="20" cy="{yy}" r="5.5" fill="#fff" stroke="#123047" stroke-width="2.5"/><text x="54" y="{yy+5}" font-size="13" fill="#123047">junction</text></g>')
# traversal callout
A(f'''<g transform="translate(40,20)"><rect width="330" height="0" fill="none"/></g>''')
cx,cy=1085,470
A(f'<g transform="translate({cx-16},{cy})"><rect width="300" height="150" rx="14" fill="#123047" fill-opacity=".88"/>')
lines=["Fully traversable","Every junction has an even number of roads,",f"so one ride can cover every road exactly",f"once and finish where it started.",f"Grand Tour ≈ {total:.0f} km (rough, at this scale)."]
for i,t in enumerate(lines):
    A(f'<text x="16" y="{30+i*24}" font-size="{16 if i==0 else 13}" font-weight="{800 if i==0 else 500}" fill="#fff">{t}</text>')
A('</g>')
A(f'<g transform="translate(40,950)"><rect width="{5*KM}" height="8" fill="#123047"/><rect x="{5*KM}" width="{5*KM}" height="8" fill="#fff"/><text y="-6" font-size="12" font-weight="700" fill="#fff">0</text><text x="{5*KM}" y="-6" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">5</text><text x="{10*KM}" y="-6" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">10 km</text></g>')
A('<g transform="translate(1040,60)"><circle r="22" fill="#fff" fill-opacity=".85"/><path d="M0,-17 L7,7 L0,2 L-7,7z" fill="#d64545"/><text y="19" font-size="10" font-weight="800" text-anchor="middle" fill="#123047">N</text></g>')
A('<text x="1360" y="960" font-size="40" font-weight="900" text-anchor="end" fill="#fff" fill-opacity=".92">Cycloopia</text>')
A('<text x="1360" y="985" font-size="14" text-anchor="end" fill="#fff" fill-opacity=".8">low-fidelity layout v2</text>')
A('</svg>')
open('docs/cycloopia-map.svg','w').write("\n".join(out))
