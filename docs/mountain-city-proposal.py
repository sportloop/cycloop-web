"""Ashcrown v2 + Port Cadence v2 proposals -> docs/mountain-city-proposal.svg"""
import math, os
o=[]
def t(x,y,s,size=15,fill="#23303d",w=400,a="start"): o.append(f'<text x="{x:.0f}" y="{y:.0f}" font-size="{size}" fill="{fill}" font-weight="{w}" text-anchor="{a}">{s}</text>')
def rect(x,y,w,h,f,r=14,st="none"): o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}" stroke="{st}"/>')
def smooth(p):
    d=f"M{p[0][0]:.1f},{p[0][1]:.1f}"
    for i in range(len(p)-1):
        a,b,c,e=p[max(0,i-1)],p[i],p[i+1],p[min(len(p)-1,i+2)]
        d+=f"C{b[0]+(c[0]-a[0])/6:.1f},{b[1]+(c[1]-a[1])/6:.1f} {c[0]-(e[0]-b[0])/6:.1f},{c[1]-(e[1]-b[1])/6:.1f} {c[0]:.1f},{c[1]:.1f}"
    return d
def line(p,c,w,dash="",cap="round"): o.append(f'<path d="{smooth(p)}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="{cap}" stroke-linejoin="round" {"stroke-dasharray="+chr(34)+dash+chr(34) if dash else ""}/>')
def pin(x,y,n,c): o.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="14" fill="{c}" stroke="#fff" stroke-width="3"/>'); t(x,y+5,n,14,"#fff",700,"middle")
ACT=[("Orchard road",2.5,5,"#7fb24a","olive groves, stone village, riverside start"),
("Torrent gorge",2,8,"#2f9fb5","stone bridge over the river, road passes behind a waterfall"),
("Lava cutting",1.5,4,"#5b4a45","blasted through black rock, steam vents: first recovery"),
("Forest hairpins",3,10,"#2f7a45","6 hairpins, each one different: chapel, log yard, campsite, falls"),
("Alpine meadow",1.5,5,"#a3c957","chalets, cows, cable-car station: second recovery"),
("Ridge tunnel",1,7,"#6d6f86","lit tunnel with windows; enter in summer, exit in snow"),
("North balcony",3,8,"#5c87c9","cliff road, arch bridge, avalanche galleries, short dip"),
("The Wall",3,11.6,"#c23b4a","5 hairpins between snow banks, falling snow, crowds")]
W,H=1600,1500
rect(0,0,W,H,"#eef3f4",0)
t(40,52,"Mount Ashcrown: eight acts instead of nineteen hairpins",30,w=700)
t(40,80,"Same mountain, same summit. 17.5 km at 7.9%, 11 climb hairpins (was 19). Schematic, not to scale.",16,"#5a6b78")
# plan
rect(40,100,700,620,"#dce8d2")
cx,cy=385,400
for r,c in((285,"#cfdcb4"),(225,"#b9c79a"),(165,"#b6a88f"),(112,"#a19587"),(70,"#e9eef2")): o.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{r*1.08}" ry="{r*.95}" fill="{c}"/>')
o.append(f'<ellipse cx="{cx}" cy="{cy}" rx="24" ry="21" fill="#7b4f40"/>'); t(cx,cy+5,"crater",12,"#fff",400,"middle")
def P(deg,r): a=math.radians(deg); return (cx+r*1.08*math.cos(a),cy-r*.95*math.sin(a))
segs=[]
def run(a0,a1,r0,r1,n=9): return [P(a0+(a1-a0)*i/n,r0+(r1-r0)*i/n) for i in range(n+1)]
segs.append([P(-100,292)]+run(-92,-62,285,262,6))
segs.append(run(-62,-40,262,243,6))
segs.append(run(-40,-22,243,232,5))
hp=[P(-22,232)]
for i in range(6): hp.append(P(-16 if i%2 else 4,220-i*11))
hp.append(P(8,158)); segs.append(hp)
segs.append(run(8,28,158,150,5)); segs.append(run(28,46,150,140,4)); segs.append(run(46,128,140,112,12))
wl=[P(128,112)]
for i in range(5): wl.append(P(158 if i%2==0 else 136,102-i*9))
wl.append(P(176,60)); segs.append(wl)
line([P(176,60),P(190,66),P(200,88),P(214,96),P(203,118),P(222,128),P(206,150),P(222,172),P(200,200),P(178,235),P(160,268),P(166,296)],"#fff",8); line([P(176,60),P(190,66),P(200,88),P(214,96),P(203,118),P(222,128),P(206,150),P(222,172),P(200,200),P(178,235),P(160,268),P(166,296)],"#8a949c",4)
for s,a in zip(segs,ACT): line(s,"#fff",12); line(s,a[3],7)
for k,(s,a) in enumerate(zip(segs,ACT)):
    m=s[len(s)//2]; dx,dy=m[0]-cx,m[1]-cy; l=math.hypot(dx,dy); off=30 if k!=7 else -2
    if k==7: pin(*P(172,128),8,a[3])
    else: pin(m[0]+dx/l*off,m[1]+dy/l*off,k+1,a[3])
x,y=P(176,60); o.append(f'<rect x="{x-9}" y="{y-9}" width="18" height="18" fill="#c23b4a" stroke="#fff" stroke-width="3"/>')
t(x-30,y+32,"plateau",15,w=700,a="middle")
t(*P(-104,315),"start",15,w=700,a="end"); t(100,235,"descent: snow bowl,",14,"#5a6b78"); t(100,253,"6 hairpins, fast forest",14,"#5a6b78")
t(60,700,"N is up",13,"#5a6b78")
# acts list
for k,(n,km,g,c,d) in enumerate(ACT):
    yy=128+k*53; pin(785,yy,k+1,c); t(812,yy-3,f"{n}",18,w=700); t(1010,yy-3,f"{km:g} km at {g:g}%",16,"#5a6b78"); t(812,yy+18,d,15,"#3c4a56")
# profile
px,py,pw,ph=790,700,760,130
def X(k): return px+pw*k/17.5
def Y(e): return py-ph*(e-60)/1400
k=0;e=60
for n,km,g,c,d in ACT:
    e2=e+km*g*10; o.append(f'<polygon points="{X(k)},{py} {X(k)},{Y(e)} {X(k+km)},{Y(e2)} {X(k+km)},{py}" fill="{c}"/>'); k+=km;e=e2
o.append(f'<line x1="{px}" y1="{py}" x2="{X(16)}" y2="{Y(1438)}" stroke="#23303d" stroke-width="2" stroke-dasharray="6 5"/>')
t(px,py-ph+6,"dashed: today's climb, one steady slope",14,"#5a6b78"); t(px+pw,Y(1440)-8,"1,438 m",14,a="end",w=700)
# ---- city
Y0=770
t(40,Y0+32,"Port Cadence: a downtown crit with a reason for every corner",30,w=700)
t(40,Y0+60,"2.4 km lap (was 3.2 km of right angles, under 2 m of height range). About 20 m climbing per lap.",16,"#5a6b78")
rect(40,Y0+80,820,630,"#dfe3e2")
o.append(f'<path d="M640,{Y0+80}H846a14,14 0 0 1 14,14V{Y0+696}a14,14 0 0 1 -14,14H700C720,{Y0+560} 690,{Y0+420} 715,{Y0+300}S650,{Y0+150} 640,{Y0+80}Z" fill="#7cc7dd"/>')
o.append(f'<ellipse cx="250" cy="{Y0+265}" rx="150" ry="115" fill="#e3cfae"/>'); t(250,Y0+205,"Old Town hill",16,w=700,a="middle")
o.append(f'<path d="M40,{Y0+505}C200,{Y0+470} 420,{Y0+480} 712,{Y0+400}" fill="none" stroke="#7cc7dd" stroke-width="26"/>'); t(70,Y0+535,"canal",14,"#2d7f99")
t(775,Y0+200,"harbour",17,"#1f6f8a",700,"middle")
rect(110,Y0+570,330,120,"#c9d3de",8); t(275,Y0+676,"Business district",16,w=700,a="middle")
# course (clockwise), pieces: quay (down/left along harbour), hairpin, boulevard west, bridge, climb etc
y=lambda v:Y0+v
quay=[(650,y(560)),(655,y(470)),(672,y(380)),(660,y(290)),(632,y(205))]
hair=[(632,y(205)),(618,y(165)),(585,y(160)),(578,y(195)),(570,y(240))]
market=[(570,y(240)),(555,y(300)),(500,y(330)),(455,y(365))]
prime=[(455,y(365)),(390,y(372)),(330,y(340)),(285,y(290)),(262,y(255))]
sq=[(262,y(255)),(215,y(225)),(160,y(262)),(150,y(320))]
down=[(150,y(320)),(165,y(400)),(150,y(470)),(165,y(555))]
roll=[(165,y(555)),(240,y(540)),(330,y(560)),(430,y(540)),(520,y(575)),(570,y(640))]
last=[(570,y(640)),(605,y(668)),(640,y(640)),(650,y(560))]
C=[("Finish quay",quay,"#2f9fb5","300 m flat sprint along the harbour wall, ships and grandstands"),
("Lighthouse hairpin",hair,"#c23b4a","180° dead turn round the harbour light: the field compresses"),
("Market arcade",market,"#8a6bb1","under a glass-roofed market hall, riders through the stalls"),
("Cathedral climb",prime,"#c9822b","brick prime, 220 m at 5%, kicking to 8% at the square"),
("Cathedral square",sq,"#a0722f","sweep round the fountain, big crowd, widest view of the city"),
("Canal descent",down,"#2f7a45","fast 4% drop with a chicane onto the canal bridge"),
("Business rollers",roll,"#4b6cb7","three rollers between glass towers, trams and big screens"),
("Flag turn",last,"#6d6f86","135° dead turn, then 200 m to the line")]
whole=sum((c[1] for c in C),[])
for c in C: line(c[1],"#fff",20)
for c in C: line(c[1],c[2],12)
PINS=[(690,y(380)),(600,y(128)),(538,y(350)),(362,y(400)),(172,y(205)),(112,y(430)),(330,y(600)),(618,y(695))]
for k,(p,c) in enumerate(zip(PINS,C)): pin(*p,k+1,c[2])
o.append(f'<line x1="634" y1="{y(470)}" x2="676" y2="{y(470)}" stroke="#23303d" stroke-width="6" stroke-dasharray="5 4"/>'); t(690,y(475),"start / finish",15,w=700)
for k,(n,_,c,d) in enumerate(C):
    yy=Y0+115+k*56; pin(905,yy,k+1,c); t(932,yy-3,n,18,w=700); t(932,yy+18,d,15,"#3c4a56")
yy=Y0+590
t(890,yy,"Around it: curved streets climbing to the cathedral, canals, a square,",16); t(890,yy+23,"towers and a working harbour, so each district looks different.",16)
t(890,yy+58,"Kept: the stadium, Harbour Hill, the docks, the promenade, and all four",16); t(890,yy+81,"road junctions, so the ride-every-road tour still works.",16)
open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"mountain-city-proposal.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" font-family="Avenir Next, Helvetica, Arial, sans-serif">'+"".join(o)+"</svg>")
