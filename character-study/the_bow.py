"""The Bow. An original miniature stage performance, built in Blender 5.2.
Run blender -b --factory-startup -P the_bow.py -- --help for render options.
The scene including its geometry, surface textures and gestures is self-contained.
"""
import argparse
import bpy
from math import cos, sin, sqrt, pi, atan2
from mathutils import Vector as V, Euler, Matrix
from pathlib import Path
import random
import sys

parser = argparse.ArgumentParser()
parser.add_argument("--frames", nargs="*", type=int, default=[])
parser.add_argument("--width", type=int, default=640)
parser.add_argument("--samples", type=int, default=6)
parser.add_argument("--save", action="store_true")
parser.add_argument("--all", action="store_true", help="Render one full cycle")
parser.add_argument("--motion", action="store_true")
parser.add_argument("--cpu", action="store_true")
parser.add_argument("--out", default="proofs")
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
HERE = Path(__file__).resolve().parent
OUT = HERE / args.out
OUT.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = random.Random(24021)
tau = 2*pi
X,Y,Z = V((1,0,0)),V((0,1,0)),V((0,0,1))
zero = V((0,0,0))
length = 168
fps = 24
scene.frame_start,scene.frame_end,scene.render.fps = 1,length,fps

def rgb(h):
    if isinstance(h,tuple): return h
    return tuple(((v/255+.055)/1.055)**2.4 if v>10 else v/3294.6 for v in bytes.fromhex(h)) + (1.,)

def material(name, color, rough=.45, metal=0., *, noise=0, bump=.14, deep=None, silk=0, coat=0, emit=0, stretch=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgb(color)
    if mat.node_tree is None: mat.use_nodes = True
    tree=mat.node_tree
    nodes=tree.nodes
    link=tree.links.new
    bs=nodes.get('Principled BSDF')
    def set_value(key,value):
        if key in bs.inputs: bs.inputs[key].default_value=value
    set_value('Base Color',rgb(color))
    set_value('Roughness',rough)
    set_value('Metallic',metal)
    set_value('Sheen Weight',silk)
    set_value('Coat Weight',coat)
    set_value('Coat Roughness',.13)
    if emit:
        set_value('Emission Color',rgb(color))
        set_value('Emission Strength',emit)
    if noise:
        n=nodes.new('ShaderNodeTexNoise')
        n.location=(-640,80)
        n.inputs['Scale'].default_value=noise
        n.inputs['Detail'].default_value=2.5
        n.inputs['Roughness'].default_value=.65
        if stretch:
            tex=nodes.new('ShaderNodeTexCoord')
            tex.location=(-1180,80)
            f=nodes.new('ShaderNodeVectorMath')
            f.operation='MULTIPLY'
            f.location=(-900,80)
            f.inputs[1].default_value=stretch
            link(tex.outputs['Generated'],f.inputs[0])
            link(f.outputs[0],n.inputs['Vector'])
        if deep:
            ramp=nodes.new('ShaderNodeValToRGB')
            ramp.location=(-390,320)
            for pt,col,x in zip(ramp.color_ramp.elements,[deep,color],[.22,.8]):
                pt.color=rgb(col)
                pt.position=x
            link(n.outputs['Fac'],ramp.inputs[0])
            link(ramp.outputs['Color'],bs.inputs['Base Color'])
        b=nodes.new('ShaderNodeBump')
        b.location=(-300,-90)
        b.inputs['Strength'].default_value=bump
        b.inputs['Distance'].default_value=.012
        link(n.outputs['Fac'],b.inputs['Height'])
        link(b.outputs[0],bs.inputs['Normal'])
    return mat

def group(name):
    global coll
    coll=bpy.data.collections.new(name)
    scene.collection.children.link(coll)

def put(name,data,parent=None,p=(0,0,0),rot=(0,0,0)):
    o=bpy.data.objects.new(name,data)
    coll.objects.link(o)
    if parent: o.parent=parent
    o.location=p
    o.rotation_euler=rot
    if data is None: o.empty_display_size=.08
    return o

def empty(name,parent=None,p=(0,0,0),rot=(0,0,0)):
    return put(name,None,parent,p,rot)

def mesh(name,v,f,m,parent=None,p=(0,0,0),smooth=True,rot=(0,0,0)):
    d=bpy.data.meshes.new(name)
    d.from_pydata(v,[],f)
    d.update()
    if smooth: d.shade_smooth()
    if m: d.materials.append(m)
    return put(name,d,parent,p,rot)

def soften(o,level=1):
    md=o.modifiers.new("Silhouette",'SUBSURF')
    md.levels=level
    md.render_levels=level
    return o

def rounding(o,r=.01):
    b=o.modifiers.new("Rounded edge",'BEVEL')
    b.width=r
    b.segments=3
    b.harden_normals=True
    return o

def panel(o,width=.01):
    md=o.modifiers.new("Cloth edge",'SOLIDIFY')
    md.thickness=width
    return o

def grid(n,m,loop=False,flip=False):
    faces=[]
    for i in range(m-1):
        for j in range(n if loop else n-1):
            a,b=i*n+j,i*n+(j+1)%n
            q=(a,b,b+n,a+n)
            faces.append(q[::-1] if flip else q)
    return faces

def lathe(name,profile,m,parent=None,p=(0,0,0),rot=(0,0,0),seg=48,sub=1):
    # Each station sets height, half width, depth, then optional fore-aft and lateral offset.
    vertices=[]
    for c in profile:
        z,rx,ry,dy,dx=(list(c)+[0,0])[:5]
        for j in range(seg):
            a=j*tau/seg
            vertices.append((dx+rx*cos(a),dy+ry*sin(a),z))
    faces=grid(seg,len(profile),True)
    faces.append(tuple(reversed(range(seg))))
    faces.append(tuple(range(len(vertices)-seg,len(vertices))))
    o=mesh(name,vertices,faces,m,parent,p,rot=rot)
    return soften(o,sub) if sub else o

def ball(name,p,scale,m,parent=None,rot=(0,0,0),n=32):
    angles=[-pi*.5+.003+(pi-.006)*j/(n//2) for j in range(n//2+1)]
    return lathe(name,[(scale[2]*sin(s),scale[0]*cos(s),scale[1]*cos(s)) for s in angles],m,parent,p,rot,n,0)

def box(name,p,scale,m,par=None,bevel=0):
    v=[(i*scale[0],j*scale[1],k*scale[2]) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    f=[(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)]
    o=mesh(name,v,f,m,par,p,False)
    return rounding(o,bevel) if bevel else o

def strand(name,ps,r,m,parent=None,radii=None,cyclic=False,smooth=True,detail=2):
    d=bpy.data.curves.new(name,'CURVE')
    d.dimensions='3D'
    d.resolution_u=10
    d.bevel_depth=r
    d.bevel_resolution=detail
    d.use_fill_caps=True
    sp=d.splines.new('BEZIER' if smooth else 'POLY')
    pts=sp.bezier_points if smooth else sp.points
    pts.add(len(ps)-1)
    for i,(pt,pos) in enumerate(zip(pts,ps)):
        if smooth:
            pt.co=pos
            pt.handle_left_type=pt.handle_right_type='AUTO'
        else: pt.co=(*pos,1)
        if radii: pt.radius=radii[i]
    sp.use_cyclic_u=cyclic
    d.materials.append(m)
    return put(name,d,parent)

def loop(name,parent,p,rx,ry,r,m,tilt=0):
    return strand(name,[(p[0]+rx*cos(t),p[1]+ry*sin(t),p[2]+tilt*cos(t)**2) for t in (i*tau/48 for i in range(48))],r,m,parent,cyclic=True)

def bunch(name,segments,m,parent):
    # Very fine tapered filaments in a single mesh.
    verts,faces=[],[]
    for a,b,c,width in segments:
        axis=(c-a).normalized()
        s=axis.orthogonal().normalized()*width
        t=axis.cross(s)
        k=len(verts)
        for pt,w in ((a,1.),(b,.52)):
            verts.extend(pt+(s*cos(u)+t*sin(u))*w for u in (0,tau/3,2*tau/3))
        verts.append(c)
        for i in range(3):
            nxt=(i+1)%3
            faces.extend(((k+i,k+nxt,k+3+nxt,k+3+i),(k+3+i,k+3+nxt,k+6)))
    return mesh(name,verts,faces,m,parent)

def fuzz(parent,p,radii,mat,count,size,keep=None):
    r=V(radii)
    found=[]
    for i in range(count):
        t=rng.random()*tau
        h=rng.uniform(-1,1)
        u=V((sqrt(1-h*h)*cos(t),sqrt(1-h*h)*sin(t),h))
        if keep and not keep(u):continue
        a=V(p)+r*u
        d=V((u.x*r.y*r.z,u.y*r.x*r.z,u.z*r.x*r.y)).normalized()
        brush=V((.19*u.x,rng.uniform(.22,.72),.34*u.z))
        l=size*(.3+.65*rng.random()+.9*rng.random()**9)
        found.append((a-.01*d,a+l*(.6*d+brush*.25),a+l*(d+brush),size*rng.uniform(.035,.081)))
    return bunch("Tapered down",found,mat,parent)

shell=material("Peacock black • cuticle","1b3940",.33,.36,noise=66,bump=.19,deep="10101b",coat=.18)
shadow=material("Ink","100e16",.38,.22)
bristles=material("Sable fibres","201721",.52,silk=.13)
satin=material("Black silk","18272c",.34,.08,noise=129,bump=.09,deep="080913",silk=.19)
coat=material("Bottle green • wool","1e5958",.58,.04,noise=71,bump=.27,deep="05262c",silk=.13)
lapel=material("Satin facing","166367",.32,.18,noise=138,bump=.09,deep="05282c",silk=.18)
cord=material("Silk piping","477e75",.32,.26)
brass=material("Antique gold","df9c47",.24,.81,noise=68,bump=.055,deep="b56126",coat=.14)
gold=material("Polished brass","f9c76a",.23,.88)
ochre=material("Brocade","ed9b47",.53,.07,noise=99,bump=.28,deep="984318",silk=.24)
maroon=material("Woven trim","66251d",.52)
linen=material("Shirt front","fff3d3",.52,noise=91,bump=.13,deep="cebda8",silk=.13)
glove=material("Kid gloves","f8eaca",.47,noise=87,bump=.1,deep="dec8ae",silk=.16)
stitch=material("Felled seam","ad815b",.54)
bow=material("Oxblood faille","c82336",.38,noise=123,bump=.14,deep="650924",silk=.25)
bowedge=material("Silk fold","730b23",.32)
hatfelt=material("Beaver felt","231921",.5,noise=135,bump=.22,deep="090e18",silk=.22)
leather=material("Patent calf","2f1417",.26,.12,noise=54,bump=.04,deep="140e13",coat=.58)
welt=material("Welt","502621",.4,.13)
pants=material("Midnight serge","242338",.53,.015,noise=74,bump=.29,deep="0b1321",silk=.11)
group("01   |   The gentleman")
body=empty("Spine")
hip=empty("Hips")
head=empty("Head",body)
hat=empty("Top hat",head)
tie=empty("Tie",body)
wings={}
brows={}
feelers={}
arms={}
feet={}

# Face. The tiny lenses cover a curved surface individually, catching the lights
# as the head turns. A darker lacquer layer sits underneath the lens array.
group("02   |   Face and feelers")
eyeBase=material("Ruby glass • bed","42051a",.24,.21,coat=.27)
facets=[material("Garnet lenses",h,.26,.36,coat=.36) for h in ("981128","aa172a","760b24","c02128","840822")]
antenna=material("Warm chitin","442124",.28,.2,coat=.16)
face=material("Muzzle • smoke","41333a",.51,.15,noise=72,bump=.22,deep="16202b",silk=.15)
ball("Head capsule",(0,-.135,3.38),(.80,.645,.665),shell,head,n=64)
fuzz(head,(0,-.135,3.38),(.802,.646,.667),bristles,7000,.047,lambda u:u.y>-.24 or u.z<-.35 or abs(u.x)<.23)
ball("Chin",(0,-.541,3.084),(.324,.268,.255),face,head)
fuzz(head,(0,-.541,3.084),(.324,.267,.256),bristles,1300,.021,lambda u:u.z<-.14)
smile=empty("Smile",head,(0,-.777,3.013))
smileCurve=strand("A quiet grin",[(-.143,-.757,3.036),(-.115,-.785,2.999),(-.01,-.80,2.988),(.11,-.778,3.008),(.162,-.756,3.046)],.015,shadow,smile,[.15,.83,1,.85,.12])
smileCurve.location=-smile.location
whiskers={}
ball("Rostrum",(0,-.734,3.194),(.117,.149,.179),shell,head,(.28,0,0))
for s in (-1,1):
    ball("Labellum",(s*.071,-.868,3.119),(.092,.09,.069),antenna,head,(0,s*.24,s*.06))
    whiskers[s]=empty("Whisker",head)
    strand("Waxed whisker",[(s*.035,-.825,3.105),(s*.142,-.828,3.099),(s*.238,-.808,3.121),(s*.271,-.8,3.172),(s*.243,-.81,3.185)],.029,shadow,whiskers[s],[.6,1.12,.72,.44,.07])
    eye=empty("Compound eye",head,(s*.458,-.48,3.413),(.03,s*.165,s*.444))
    ball("Socket",(0,.037,0),(.457,.384,.543),shell,eye,n=56)
    ball("Cornea base",(0,0,0),(.424,.357,.509),eyeBase,eye,n=48)
    vv,ff,ids=[],[],[]
    step=.074
    def lenspoint(a,b,g):
        return V((.427*sin(a)*cos(b),-.362*cos(a)*cos(b),.513*sin(b)))*(1+g)
    for i in range(-21,22):
        b=i*step*.765
        n=max(6,int(tau*cos(b)/step))
        for j in range(n):
            a=(j+.5*(i%2))*tau/n-pi
            if abs(a)>2.22: continue
            base=len(vv)
            vv.append(lenspoint(a,b,.007))
            color=rng.choice((0,0,1,2,3,4,4))
            for k in range(6):
                angle=(k+.5)*tau/6
                vv.append(lenspoint(a+cos(angle)*tau/n*.546,b+sin(angle)*step*.488,0))
                ff.append((base,base+k+1,base+(k+1)%6+1))
                ids.append(color)
    o=mesh("Ommatidia",vv,ff,facets[0],eye)
    for m in facets[1:]: o.data.materials.append(m)
    o.data.polygons.foreach_set('material_index',ids)
    brow=brows[s]=empty("Brow",head)
    strand("Velvet brow",[(s*.132,-.762,3.63),(s*.27,-.811,3.743),(s*.46,-.765,3.795),(s*.707,-.582,3.71)],.061,bristles,brow,[.38,1.04,.84,.07])
    for j in range(7):
        p=V((s*(.2+j*.045),-.793+j*.007,3.682+.033*j-.0023*j*j))
        strand("Brow hair",[p,p+V((s*.069,-.01,.055)),p+V((s*.1,0,.068))],.01,bristles,brow,[1,.73,0])
    # A short club and a fine, forked arista on either side of the face.
    a=feelers[s]=empty("Arista",head)
    ball("Antennal socket",(s*.094,-.751,3.58),(.06,.07,.10),antenna,head,(.29,0,0))
    strand("Arista",[(s*.094,-.778,3.58),(s*.131,-.925,3.696),(s*.236,-1.004,3.826),(s*.341,-1.048,3.888)],.021,shadow,a,[1.25,.88,.56,.16])
    ball("Antenna tip",(s*.342,-1.05,3.889),(.028,.024,.042),antenna,a,(0,s*.72,0))
    for i in range(6):
        v=V((s*(.157+i*.016),-.954-.011*i,3.741+i*.02))
        strand("Antennal seta",[v,v+V((-s*.009,-.02,.048+i*.004))],.005,bristles,a,[1,0],smooth=False)

group("03   |   Millinery")
hatOrigin=V((0,-.129,3.91))
crown=lathe("Silk top hat",[(0,.664,.59),(.024,.67,.60),(.101,.635,.575),(.345,.617,.555),(.63,.687,.611),(.716,.704,.622),(.744,.692,.61),(.762,.653,.582),(.767,.56,.49),(.764,.04,.04)],hatfelt,hat,hatOrigin,seg=80)
profile=[(.52,.48,0),(.85,.749,-.017),(1.009,.861,-.017),(1.027,.882,0),(1.017,.883,.023),(.86,.762,.03),(.64,.576,.035),(.52,.48,.032)]
vv=[]
for rx,ry,h in profile:
    for j in range(80):
        a=tau*j/80
        vv.append((rx*cos(a),ry*sin(a),h+.083*(cos(a)*rx)**2+.023*sin(a)))
soften(mesh("Curled brim",vv,grid(80,len(profile),True),hatfelt,hat,hatOrigin),2)
strand("Bound brim",[(1.021*cos(t),.882*sin(t),.012+.086*cos(t)**2+.023*sin(t)) for t in [i*tau/64 for i in range(64)]],.014,satin,hat,cyclic=True).location=hatOrigin
lathe("Bordeaux ribbon",[(.072,.659,.585),(.082,.667,.603),(.112,.649,.587),(.204,.64,.581),(.232,.64,.581),(.239,.623,.565)],bow,hat,hatOrigin,seg=64)
for h in (.1,.125,.151,.177,.204,.229):
    loop("Ribbon weave",hat,hatOrigin+Z*h,.668-h*.12,.605-h*.10,.0035,bowedge)
loop("Crown detail",hat,hatOrigin+Z*.732,.696,.617,.01,satin)
ball("Cockade",(.459,-.552,4.081),(.119,.037,.083),bowedge,hat,(0,-.35,.68))
ball("Hat pin",(.463,-.577,4.087),(.062,.027,.066),brass,hat,(0,0,.68))
ball("Hat pin cabochon",(.476,-.591,4.091),(.036,.017,.037),shell,hat,(0,0,.68))
# Small pheasant plume cut from two convex vanes.
plumeMat=material("Pheasant • tawny","d9a15c",.55,.17,noise=56,bump=.21,deep="764421",silk=.19)
def feather(t):
    return V((.455+.373*t-.063*sin(pi*t),-.57+.067*t,4.065+.543*t-.156*t*t))
for s in (-1,1):
    v=[]
    for i in range(42):
        t=i/41
        w=sin(t*pi)**.67*(1.02-.63*t)*(.097+rng.random()*.012)*s
        v.extend([feather(t),feather(t)+V((-.86*w,.02,w*.74))])
    m=mesh("Plume",v,grid(2,42),plumeMat,hat)
    m.data.materials.append(maroon)
    for i,f in enumerate(m.data.polygons): f.material_index=1 if i%10<3 else 0
strand("Quill",[feather(i*.2) for i in range(6)],.0065,brass,hat,[1,1,.7,.66,.46,0])

group("04   |   The tailor")
lathe("High collar",[(2.47,.217,.224),(2.68,.217,.222),(2.87,.264,.22),(2.97,.22,.222)],linen,body)
coatShape=[(1.27,.322,.248,.05),(1.31,.451,.321,.028),(1.52,.483,.378,.009),(1.72,.435,.366,0),(1.9,.446,.355,.004),(2.13,.524,.39,.018),(2.38,.594,.416,.033),(2.493,.60,.37,.044),(2.562,.542,.335,.027),(2.693,.205,.214,.015)]
lathe("Dinner jacket",coatShape,coat,body,seg=64)
def section(z):
    for a,b in zip(coatShape,coatShape[1:]):
        if z<=b[0]:
            f=max(0.,(z-a[0])/(b[0]-a[0]))
            return [v+f*(w-v) for v,w in zip(a[1:],b[1:])]
    return coatShape[-1][1:]
def chest(x,z,bias=0):
    rx,ry,dy=section(z)
    return V((x,dy-ry*sqrt(max(.04,1-(x/rx)**2))-bias,z))
def cut(name,stations,mat,d,sign=1):
    vv=[]
    for z,l,r in stations:
        for j in range(11):
            u=j/10
            vv.append(chest(sign*(l*(1-u)+r*u),z,d+.014*sin(u*pi)))
    o=soften(mesh(name,vv,grid(11,len(stations),flip=sign<0),mat,body),2)
    return panel(o,.01)

cut("Saffron vest",[(1.298,-.025,.025),(1.44,-.17,.17),(1.88,-.181,.181),(2.25,-.32,.32),(2.55,-.214,.214),(2.6,-.18,.18)],ochre,.034)
cut("Pleated bib",[(2.08,-.003,.003),(2.323,-.161,.161),(2.55,-.217,.217),(2.665,-.178,.178)],linen,.066)
for j in (-2,-1,0,1,2):
    strand("Pintuck",[chest(.041*j,z,.087) for z in (2.146+abs(j)*.07,2.378,2.541)],.0075,linen,body)
for s in (-1,1):
    cut("Faced lapel",[(1.391,.094,.188),(1.65,.13,.241),(1.96,.173,.314),(2.238,.244,.457),(2.416,.267,.50),(2.437,.285,.426),(2.49,.249,.495),(2.617,.19,.303),(2.651,.175,.195)],lapel,.069,s)
    strand("Rolled edge",[chest(s*x,z,.080) for x,z in ((.097,1.39),(.126,1.65),(.178,1.96),(.233,2.208),(.271,2.421),(.246,2.515),(.181,2.647))],.013,cord,body,[.2,.66,1,1,1,.97,.35])
    strand("Lapels • notch",[chest(s*x,z,.069) for x,z in ((.339,2.182),(.473,2.39),(.383,2.435),(.45,2.488),(.256,2.606))],.008,cord,body,[.1,.87,.64,1,.1],smooth=False)
    cut("Collar leaf",[(2.413,.145,.152),(2.558,.036,.269),(2.665,.019,.212),(2.687,.027,.201)],linen,.098,s)
    strand("Slanted welt pocket",[chest(s*x,z,.049) for x,z in ((.253,1.633),(.335,1.65),(.436,1.718))],.022,cord,body,[.4,1,.46])
    # The cutaway tails extend past the waist and fan out behind the legs.
    vv=[]
    for i in range(18):
        u=i/17
        for j in range(9):
            v=j/8
            x=s*(.035+.26*v+.16*u+v*.133*u)
            vv.append((x,.061+.312*(1-v*v)+.316*u+.12*u*v,1.62-.99*u+.27*u*v))
    panel(soften(mesh("Tailcoat",vv,grid(9,18),coat,body)),.022)
for i,z in enumerate([1.511,1.704,1.897,2.09,2.271,2.41]):
    p=chest(0,z,.064 if i<4 else .102)
    ball("Domed waistcoat button",p,(.043,.028,.043) if i<4 else (.022,.018,.022),brass if i<4 else shadow,body,n=20)
    if i<4: ball("Button inset",p-Y*.025,(.025,.009,.025),gold,body,n=16)
for i in range(20):
    t=i/19
    pt=chest(.345*t,1.7-.126*sin(pi*t)-.036*t,.117)
    link=loop("Watch chain",body,(0,0,0),.021,.011,.0042,gold)
    link.location=pt
    link.rotation_euler=(.5*pi if i%2 else .22,atan2(.39*cos(t*pi),.345),t*.64)
for s in (-1,1):
    # The four folded planes converge on the knot.
    vv=[]
    for i in range(11):
        u=i/10
        for j in range(10):
            v=j/9-.5
            vv.append((s*(.03+.298*u-.036*v*v),-.447-.046*sin(pi*u)-.041*cos(4*pi*v)*(1-.74*u)+u*.05,2.604+v*(.124+.243*u)+u*.019))
    b=soften(mesh("Silk bow",vv,grid(10,11),bow,tie),2)
    panel(b,.042)
    strand("Fold of tie",[(s*.043,-.521,2.587),(s*.146,-.509,2.604),(s*.275,-.444,2.635)],.011,bowedge,tie,[.4,.81,.02])
ball("Four-in-hand",(0,-.516,2.61),(.098,.076,.108),bow,tie)
loop("Upper edge of collar",body,(0,0,2.758),.241,.221,.012,linen)

# Small folded pocket square on the breast, above the narrow welt.
for i in range(3):
    u=.384+i*.046
    p0=chest(u-.049,2.235,.04)
    p1=chest(u+.061,2.251,.04)
    p2=chest(u+.008,2.365-i*.023,.048)
    panel(mesh("Pocket square",[p0,p1,p2],[(0,1,2)],linen,body),.009)
strand("Ticket pocket",[chest(x,2.24+(x-.356)*.126,.065) for x in (.355,.439,.518)],.019,lapel,body,[.11,1,.47])
group("05   |   Wings")
vein=material("Wing vein • bronze","75583a",.28,.5)
membrane=material("Shot silk • wing","afcfc5",.21,.25,coat=.28)
tree=membrane.node_tree
bs=tree.nodes.get('Principled BSDF')
bs.inputs['Thin Film Thickness'].default_value=410
bs.inputs['Thin Film IOR'].default_value=1.33
glass=tree.nodes.new('ShaderNodeBsdfTransparent')
glass.location=(70,-310)
mix=tree.nodes.new('ShaderNodeMixShader')
mix.location=(390,140)
mix.inputs[0].default_value=.34
tree.links.new(glass.outputs[0],mix.inputs[1])
tree.links.new(bs.outputs[0],mix.inputs[2])
tree.nodes.get("Material Output").location=(660,140)
tree.links.new(mix.outputs[0],tree.nodes.get("Material Output").inputs[0])
for s in (-1,1):
    w=wings[s]=empty("Wing",body)
    def pos(u,v):
        # Span first, then the curved chord. Veins use the same parameterization.
        breadth=.35*(max(.00005,sin(pi*u))**.57)*(.53+.86*u)
        return V((s*(.333+1.29*u+.12*sin(u*pi)+.681*breadth*v),
                  .274+u*.752-.21*breadth*v+.055*sin(pi*u)*(1.-v*v),
                  2.453-.872*u+.154*sin(pi*u)+.808*breadth*v))
    v=[pos(i/48.,(j-9)/9.) for i in range(49) for j in range(19)]
    mesh("Membrane",v,grid(19,49),membrane,w)
    for val in (-1,-.63,-.154,.337,.763,1):
        n=35
        ps=[pos(i/n,val+.113*sin(tau*i/n)*(1-abs(val))) for i in range(n+1)]
        strand("Radius",ps,.0095 if abs(val)==1 else .0052,vein,w,[1.16-.45*i/n for i in range(n+1)])
    for u,l,r,d in ((.17,-1,.337,.045),(.27,.337,1,-.023),(.51,-.63,.337,.039),(.68,.337,1,-.08),(.793,-1,-.154,-.089),(.865,-.154,.337,.079)):
        strand("Crossvein",[pos(u+j*d/6,l+(r-l)*j/6+.113*sin(tau*(u+j*d/6))*(1-abs(l+(r-l)*j/6))) for j in range(7)],.0048,vein,w)
    hairs=[]
    for i in range(126):
        a=pos((i+.5)/126,-1.)
        b=a+V((s*.005,.008,-.017))*rng.uniform(.5,1.5)
        hairs.append((a,a.lerp(b,.52),b,.0016))
    bunch("Trailing edge",hairs,bristles,w)

group("06   |   Boots and trousers")
ball("Seat",(0,.036,1.364),(.407,.307,.215),pants,hip)
for s in (-1,1):
    planted=V((s*.364,s*.084,0.))
    shoe=empty("Oxford",None,planted,(0,0,s*.309))
    ball("Heel",(0,.057,.067),(.157,.163,.066),shadow,shoe)
    lathe("Stacked sole",[(.022,.147,.305,-.18),(.023,.191,.384,-.18),(.052,.2,.393,-.18),(.088,.205,.397,-.18),(.102,.184,.375,-.18)],shadow,shoe)
    loop("Goodyear welt",shoe,(0,-.18,.082),.194,.39,.014,welt)
    lathe("Oxford shoe",[(.08,.185,.377,-.178),(.103,.205,.394,-.18),(.177,.195,.38,-.18),(.214,.172,.31,-.143),(.238,.154,.191,-.062),(.301,.132,.127,.005),(.329,.116,.111,.014)],leather,shoe,seg=48,sub=2)
    strand("Toe cap",[(-.18,-.332,.126),(-.119,-.324,.194),(0,-.314,.218),(.118,-.324,.194),(.18,-.332,.126)],.0065,welt,shoe)
    for j in range(4):
        y=-.239+j*.033
        z=.245+j*.017
        strand("Laces",[(-.073,y,z-.017),(0,y-.018,z),(.073,y+.006,z-.011)],.009,shadow,shoe)
        for h in (-1,1):ball("Eyelet",(h*.071,y,z-.019),(.013,.011,.011),brass,shoe,n=12)
    upper=empty("Thigh")
    lower=empty("Calf")
    lathe("Trousers",[(0,.124,.137),(.027,.19,.183),(.19,.192,.193),(.78,.123,.123),(.954,.15,.14),(1.04,.108,.105)],pants,upper)
    lathe("Pressed leg",[(-.07,.115,.106),(.02,.148,.141),(.105,.132,.13),(.57,.122,.12),(.769,.126,.129),(.807,.151,.15),(.849,.142,.145),(.91,.147,.145),(.986,.146,.144),(.996,.13,.129)],pants,lower)
    ball("Knee fold",(0,0,0),(.138,.132,.21),pants,lower,n=24)
    loop("Trouser hem",lower,(0,0,.904),.146,.145,.008,satin)
    strand("Trouser stripe",[(-s*.143,0,.055),(-s*.126,0,.328),(-s*.134,0,.721),(-s*.147,0,.922)],.0065,satin,lower)
    feet[s]=(upper,lower,planted+Z*.294)

group("07   |   Four arms")
# Wrist-local fingers point along +Z. Palms rotate separately from the sleeves.
# All four gloves use jointed digits, tapered fingertips and a thumb pad.
def make_arm(s,main):
    upper=empty("Shoulder" if main else "Lower shoulder")
    fore=empty("Elbow")
    wrist=empty("Glove")
    k=1 if main else .825
    thick=.139 if main else .095
    for o,shape in ((upper,[(-.088,.4),(-.017,1),(.122,1.07),(.243,1),(.714,.777),(.864,.776),(.917,.887),(.976,.81),(1.064,.675),(1.095,.12)]),
                    (fore,[(-.114,.18),(-.058,.676),(.028,.81),(.145,.892),(.21,.772),(.25,.934),(.314,.827),(.76,.67),(.83,.75),(.86,.69)])):
        lathe("Barathea sleeve",[(u,thick*w,thick*w) for u,w in shape],coat,o,seg=24)
    ball("Padded shoulder",(0,0,.049),(thick*1.03,thick*1.045,.231),coat,upper,n=24)
    ball("Inside elbow",(0,0,.01),(thick*.774,thick*.777,.164),coat,fore,n=24)
    lathe("Cuff",[(.819,thick*.662,thick*.663),(.86,thick*.707,thick*.707),(.974,thick*.741,thick*.741),(.992,thick*.552,thick*.552)],linen,fore,seg=28)
    loop("French cuff",fore,(0,0,.951),thick*.72,thick*.72,.004,stitch)
    loop("Surgeon cuff",fore,(0,0,.82),thick*.715,thick*.715,.006,cord)
    strand("Sleeve seam",[(0,-thick*rad,h) for h,rad in [(.19,.81),(.29,.877),(.54,.776),(.68,.735),(.82,.705)]],.0034,cord,fore,[0,.95,1.,1.,.12])
    for u in (.598,.682,.769):
        ball("Sleeve button",(0,-thick*(.89-.223*u),u),(.022*k,.014*k,.026*k),brass,fore,n=16)
    ball("Palm",(0,0,.123),(.132,.085,.163),glove,wrist,n=28)
    ball("Thumb pad",(-s*.074,.01,.108),(.071,.078,.104),glove,wrist,(.0,-s*.26,0.))
    loop("Piped cuff",wrist,(0,0,.036),.10,.075,.011,linen)
    for u in (-.053,0,.053):
        strand("Back seam",[(u*.63,-.047,.042),(u*.9,-.08,.143),(u,-.068,.198)],.0047,stitch,wrist,[.23,.87,.12])
    digits=[]
    for n,f in enumerate((-.082,0,.082)):
        a=empty("Digit",wrist,(s*f,.0,.195))
        l=(.127,.144,.121)[n]
        b=empty("Finger joint",a,(0,0,l))
        ball("Phalanx",(0,0,l*.47),(.048,.052,l*.5+.029),glove,a,n=18)
        ball("Fingertip",(0,.004,.043),(.043,.046,.084),glove,b,(-.16,0,0),n=20)
        digits.append((a,b))
    thumb=empty("Thumb",wrist,(-s*.096,.026,.127))
    ball("Thumb",(0,0,.066),(.056,.057,.105),glove,thumb,n=20)
    wrist.scale=(k,k,k)
    arms[s,main]=(upper,fore,wrist,digits,thumb)
for s in (-1,1):
    make_arm(s,True)
    make_arm(s,False)

group("08   |   The little theatre")
def aim(obj,point):
    obj.rotation_euler=(V(point)-obj.location).to_track_quat('-Z','Y').to_euler()
def light(name,p,target,power,color,w=2,h=2,kind='AREA',angle=.9):
    d=bpy.data.lights.new(name,kind)
    d.energy=power
    d.color=rgb(color)[:3]
    if kind=='AREA':
        d.shape='RECTANGLE'
        d.size=w
        d.size_y=h
    if kind=='SPOT':
        d.shadow_soft_size=w
        d.spot_size=angle
        d.spot_blend=.78
    a=put(name,d,None,p)
    aim(a,target)
    return a
world=bpy.data.worlds.new("Stage black")
if world.node_tree is None: world.use_nodes = True
world.node_tree.nodes.get('Background').inputs[0].default_value=rgb("515268")
world.node_tree.nodes.get('Background').inputs[1].default_value=.25
scene.world=world
velvet=material("Sea glass • backdrop","25484b",.83,noise=15,bump=.095,deep="17242d",silk=.135,stretch=(5,.024,.038))
trim=material("Theatre velvet","561328",.76,noise=25,bump=.07,deep="270e22",silk=.14)
blank=material("Wings of stage","0b1018",.86)
box("Black backing",(0,6.6,4.),(18,.09,7.),blank)
for side in (0,-1,1):
    v=[]
    amount=246 if not side else 122
    for k in range(21):
        z=(k/20)*9-.28
        for j in range(amount):
            a=j/(amount-1)
            if not side:
                x=(a-.5)*20
                y=5.84+.23*cos(6*x+z*.043)+.08*sin(13.*x+z*.093)+.053*sin(4*x)
            else:
                x=side*(2.294+4.6*a-z*.006-.021*z*z+.076*sin(z*2.7+a*3))
                y=2.79+cos(a*42+z*.184)*.188+.07*sin(a*19-z*.11)+.03*sin(a*91+z*.12)
            v.append((x,y,z))
    soften(mesh("Velour drape",v,grid(amount,21),velvet if not side else trim),2)
wood=[material("Old walnut",a,.38,noise=4.6,bump=.08,deep=b,coat=.105,stretch=(.899,4.8,1.8)) for a,b in [("945136","3d1e1c"),("804130","311b19"),("7a4630","391a18"),("885338","472120")]]
for j in range(-8,11):
    box("Stage plank",(0,j*.53,-.048),(8.,.2645,.046),rng.choice(wood),bevel=.0064)
bulb=material("Tungsten","ffaf58",.29,emit=14)
housing=material("Footlight cowl","6b3a22",.29,.64)
for side in (-1,1):
    for k in range(3):
        x=side*(1.296+.421*k)
        ball("Footlight reflector",(x,2.36,.174),(.154,.166,.153),housing)
        ball("Lamp",(x,2.226,.179),(.085,.07,.082),bulb,n=22)
        if k%2==0:
            light("Practical",(x,2.103,.244),zero,8,"ff9e58",kind='POINT')
light("Key",(-3.8,-4.4,6.7),(0,0,2.64),530,"ffdcaf",2.04,3.31)
light("Skylight",(3.2,-2.9,4.3),(0,0,2.65),205,"a3d6ff",1.13,3.17)
light("Amber rim",(2.31,1.23,5.06),(0,0,2.21),618,"ffaf56",1.45,1.5)
light("Silvery rim",(-2.14,1.15,4.41),(0,.3,2.489),405,"93e2ff",1.34,2.17)
light("Catchlight",(-.88,-4.18,3.59),(0,-.42,3.3),47,"ffe5b0",1.6,.151)
light("Eye spark",(-1.69,-3.29,4.02),(0,-.56,3.473),23,"ffe9cb",.247,.247)
light("Foot bounce",(0,-2.1,.53),(0,0,2.2),26,"ffbf76",2.1,1.42)
light("Spot",(-.641,-1.44,7.192),(0,.01,0.),2220,"ffe1bd",.223,kind="SPOT",angle=.648)
light("Backdrop",(0,3.96,2.95),(-.71,5.68,2.633),106,"77eced",2.1,3.31)
for side in (-1,1):
    light("Proscenium",(side*2.2,1.51,.21),(side*2.3,2.1,2.53),34,"f97927",.61,kind="SPOT",angle=.65)

# Real lens and physical depth of field, focused just behind the near eye.
cam=put("Stage camera",bpy.data.cameras.new("Portrait lens"),None,(1.59,-11.37,3.60))
cam.data.lens=71.5
cam.data.sensor_fit='VERTICAL'
cam.data.sensor_height=36
cam.data.dof.use_dof=True
cam.data.dof.aperture_fstop=1.14
cam.data.dof.aperture_blades=8
focus=empty("Focus plane")
cam.data.dof.focus_object=focus
scene.camera=cam
aim(cam,(0,0,2.383))

def ease(a,b,x):
    t=min(1,max(0,(x-a)/(b-a)))
    return t*t*(3-2*t)
def ramp(x,*pairs):
    a,v=pairs[0]
    for b,w in pairs[1:]:
        if x<=b:
            return v+(w-v)*ease(a,b,x)
        a,v=b,w
    return v
def phase(x,a,b,c,d):
    return ease(a,b,x)*(1-ease(c,d,x))

def qrot(x=0,y=0,z=0):
    return Euler((x,y,z),'XYZ').to_quaternion()
def pivot(q,p,delta=zero):
    v=V(p)
    return Matrix.LocRotScale(v-q@v+delta,q,(1.,1.,1.))
def basis(direction,palm):
    z=V(direction).normalized()
    x=V(palm).cross(z).normalized()
    return Matrix((x,z.cross(x),z)).transposed().to_quaternion()
def so(obj,mat):
    obj.location=mat.translation
    setq(obj,mat.to_quaternion())
def setq(obj,rot):
    if obj.rotation_mode=='QUATERNION' and rot.dot(obj.rotation_quaternion)<0: rot=-rot
    obj.rotation_mode='QUATERNION'
    obj.rotation_quaternion=rot
def key(obj,f,scale=False,move=True):
    if move: obj.keyframe_insert(data_path='location',frame=f,group='Acting')
    obj.keyframe_insert(data_path='rotation_quaternion' if obj.rotation_mode=='QUATERNION' else 'rotation_euler',frame=f,group='Acting')
    if scale: obj.keyframe_insert(data_path='scale',frame=f,group='Acting')
def segment(obj,a,b,f,reference=(0,1,.031)):
    obj.location=a
    v=b-a
    obj.scale=(1,1,v.length)
    # Keep the button row on the outward side of the sleeve.
    setq(obj,basis(v,reference))
    key(obj,f,True)
def bend(a,b,pole,reach):
    across=b-a
    t=across.normalized()
    high=(pole-t*pole.dot(t)).normalized()
    return (a+b)*.5+high*sqrt(max(.0081,reach*reach-across.length_squared*.25))

def arm(s,main,f,a,b,reach,preferred,wrist_rot,curl,spread=0):
    upper,fore,wrist,digits,thumb=arms[s,main]
    elbow=bend(a,b,V(preferred),reach)
    segment(upper,a,elbow,f)
    segment(fore,elbow,b,f,(.97 if s<0 and main else 0,1,.073))
    wrist.location=b
    setq(wrist,wrist_rot)
    key(wrist,f)
    for j,(p,q) in enumerate(digits):
        p.rotation_euler=(-curl*(.62+.135*j)-.019*j,s*(j-1)*(.064+spread),0)
        q.rotation_euler=(-curl*(.89+.13*j),0,0)
        key(p,f,move=False)
        key(q,f,move=False)
    thumb.rotation_euler=(-.78-curl*.19,-s*(.681-.41*curl+spread),s*curl*.312)
    key(thumb,f,move=False)

def act(t):
    f=t+1
    phaseT=t/length*tau
    breath=sin(phaseT*3+.21)
    listen=phase(t,31,48,129,162)
    straighten=phase(t,2,20,32,52)
    pre=phase(t,54,67,67,79)
    bowing=phase(t,74,95,104,128)
    after=phase(t,119,131,131,145)
    nod=phase(t,79,95,101,122)
    acknowledgement=phase(t,131,137,137,145)
    handUp=phase(t,49,75,122,149)
    hold=phase(t,62,73,121,132)
    lift=phase(t,73,85,108,122)
    present=phase(t,65,92,107,138)
    # Weight settles on the left leg while the right arm reaches across the silhouette.
    sway=.036*sin(phaseT*2)+.083*pre-.042*bowing-.027*after
    dip=.014*breath-.092*bowing+.047*pre+.028*after-.012*straighten
    yaw=-.143+.28*listen+.132*bowing-.053*pre
    torso=pivot(qrot(.019+.05*straighten+.495*bowing-.072*pre-.058*after+.008*breath,.054+.052*straighten-.129*listen+.039*present,yaw),(0,0,1.417),V((sway,-.011+.08*bowing,dip)))
    pelvis=pivot(qrot(.065*bowing,.023*sin(phaseT*2),yaw*.49),(0,0,1.417),V((sway,.075*bowing,dip)))
    so(body,torso)
    so(hip,pelvis)
    key(body,f)
    key(hip,f)
    for s in (-1,1):
        up,lo,heel=feet[s]
        h=pelvis@V((s*.228,.021,1.42))
        k=bend(h,heel,V((.178*s,-1.,0)),.588)
        segment(up,h,k,f)
        segment(lo,k,heel,f)

    glance=ramp(t,(0,-.261),(7,-.283),(17,-.042),(33,-.045),(40,.204),(47,.068),(68,.079),(89,-.114),(108,-.125),(128,.016),(143,-.026),(161,-.297),(168,-.261))
    tilt=ramp(t,(0,.024),(8,-.05),(24,-.158),(31,-.102),(41,.146),(52,.051),(65,-.126),(84,.046),(109,.098),(131,-.069),(149,-.084),(168,.024))
    chin=phase(t,5,17,30,40)*.212-phase(t,33,41,41,53)*.124+.083*nod-.076*lift-.046*after+.097*acknowledgement
    hm=pivot(qrot(chin-.043+.019*breath,tilt,glance),(0,-.062,2.83),V((.01*breath,0,.014*sin(phaseT*4+.56))))
    so(head,hm)
    key(head,f)
    grin=phase(t,34,47,77,94)+.94*phase(t,108,124,146,161)
    smile.scale=(.931+.21*grin,1.0,.72+grin*.735)
    smile.location.y=-.778-.012*grin
    key(smile,f,True)
    for s in (-1,1):
        turn=-s*(.222*grin+.081*sin(phaseT*5+.62*s)+.042*acknowledgement)
        so(whiskers[s],pivot(qrot(0,turn,0),(s*.065,-.815,3.108)))
        key(whiskers[s],f)
    fuss=ramp(t,(0,-.065),(17,-.069),(21,.138),(26,-.101),(30,.068),(35,-.018),(40,.006),(144,.006),(168,-.065))
    tm=pivot(qrot(0,fuss,0),(0,-.431,2.615),Y*(-.013*straighten)+Z*(.028*straighten))
    so(tie,tm)
    key(tie,f)
    doff=ramp(t,(0,0),(70,0),(74,-.029),(84,.205),(92,.217),(108,.214),(119,-.022),(124,0))
    hat_m=pivot(qrot(.084+.266*lift-.051*after,-.063+.198*lift,.073-.062*lift),hatOrigin,V((-.139*lift,-.132*lift,doff+.023)))
    so(hat,hat_m)
    key(hat,f)
    for s in (-1,1):
        arch=phase(t,33,40,44,54)+.76*phase(t,119,129,136,145)
        arch*=1.09 if s==1 else .68
        so(brows[s],pivot(qrot(0,s*(.055+.29*arch-.205*straighten),0),(s*.361,-.732,3.72),Z*(.079*arch-.054*straighten-.042*nod-.016)))
        key(brows[s],f)
        flutter=(.014+.19*phase(t,33,38,39,47)+.124*phase(t,111,117,123,133)+.065*phase(t,63,69,70,78))*sin(phaseT*31+s*.31)
        so(wings[s],pivot(qrot(-.017+.156*bowing+flutter,-s*(.06*breath+.346*present+.074*pre+flutter),s*(.123*bowing+.041*sin(phaseT*4+s)+flutter)),(s*.332,.273,2.454)))
        key(wings[s],f)
        twitch=(.032+.14*phase(t,26,34,41,52)+.08*phase(t,126,131,136,149))*sin(phaseT*14+s)
        so(feelers[s],pivot(qrot(.029*breath-.025*pre+.334*lift+.143+twitch,s*(.11*listen+twitch-.17*nod),-.06*s),(s*.094,-.773,3.583)))
        key(feelers[s],f)
        # A smaller pair of hands adjusts the knot, then catches the lapels.
        fix=phase(t,2+(s+1)*2,17+(s+1),31+(s+1)*1.7,54+(s+1))
        hipHand=V((s*(.467-.037*present),-.439-.052*bowing,1.647+.055*s+.132*bowing+.025*breath))
        collar=tm@V((s*.499,-.551,2.384+.024*s))
        pos=hipHand.lerp(collar,fix)
        pos.y-=.168*sin(pi*fix)
        pos.x+=s*.135*sin(pi*fix)
        curl=.491+.17*fix+.07*sin(phaseT*5+s)+.249*bowing
        rotation=basis((-s,.068,.367+.14*s),(0,.94,.29)).slerp(tm.to_quaternion()@basis((-s,.28,.99),(0,1,-.65)),fix)
        arm(s,False,f,torso@V((s*.429,.013,2.074)),torso@pos,.473,
            torso.to_3x3()@V((s,.181,-.51+.31*fix)),torso.to_quaternion()@rotation,curl,.041)

    # Anatomical right. The wrist follows a curved reach, then locks to the hat.
    base=V((-.762,-.173,1.51+.036*breath))
    catch=hm@hat_m@V((-1.151,-.468,3.857))
    near=base.lerp(catch,handUp)
    near+=V((-.482,-.544,.077))*sin(handUp*pi)
    edge=phase(t,58,68,68,75)+phase(t,122,128,128,136)
    near+=V((-.173,-.042,.117))*edge
    near+=V((-.132,-.033,0))*phase(t,42,52,52,66)
    wr=basis((.343,-.03,-1),(.94,.22,.37))
    mid=basis((.15,-.42,1.),(1,.41,.024))
    end=hm.to_quaternion()@hat_m.to_quaternion()@basis((.694,-.087,1.),(.89,.1,-.7))
    turn=wr.slerp(mid,phase(t,48,63,133,149)).slerp(end,hold)
    arm(-1,True,f,torso@V((-.521,.001,2.464)),torso@near,.797,
        torso.to_3x3()@V((-1.,.154-.461*handUp,.039-1.063*handUp)),torso.to_quaternion()@turn,
        .55-.46*handUp+.80*hold+.043*lift,.062+.057*(handUp-hold))
    # Anatomical left. The palm turns up just after the elbow opens.
    broad=phase(t,64,92,104,137)
    p=V((.818+.685*broad+.077*pre,-.148-.817*broad-.052*breath,1.49+.935*broad+.047*breath+.049*after))
    p+=V((.069,-.294,-.115))*sin(broad*pi)
    turn=basis((-.315,-.22,-1),(-.97,.25,.23)).slerp(basis((.937,-.59,.339),(-.22,.07,1.)),phase(t,66,90,104,139))
    arm(1,True,f,torso@V((.521,.001,2.464)),torso@p,.766,
        torso.to_3x3()@V((1.,.201-.07*broad,-.143-.99*broad)),torso.to_quaternion()@turn,
        .557-.402*broad+.075*breath,.031+.137*present)

    # The shoulder drop leads the lens by three frames.
    push=phase(t,61,100,103,156)
    cam.location=V((1.552+.71*sin(phaseT)*.68,-11.72+.119*push,3.33+.293*push))
    aim(cam,(.014+.198*push,0,2.35-.044*push))
    key(cam,f)
    focus.location=(0,-.315-.667*push,2.383)
    focus.keyframe_insert(data_path='location',frame=f)

def bloom():
    # Slight halation on the practical lamps and the highest speculars.
    g=bpy.data.node_groups.new("Stage lighting",'CompositorNodeTree')
    scene.compositing_node_group=g
    g.interface.new_socket(name="Image",in_out='OUTPUT',socket_type='NodeSocketColor')
    source=g.nodes.new('CompositorNodeRLayers')
    source.location=(-310,0)
    glow=g.nodes.new('CompositorNodeGlare')
    glow.inputs['Type'].default_value='Fog Glow'
    glow.inputs['Size'].default_value=.31
    glow.inputs['Strength'].default_value=.36
    glow.inputs['Threshold'].default_value=1.8
    out=g.nodes.new('NodeGroupOutput')
    out.location=(375,0)
    g.links.new(source.outputs[0],glow.inputs[0])
    g.links.new(glow.outputs[0],out.inputs[0])
    scene.render.use_compositing=True
    scene.render.compositor_device='CPU' if args.cpu else 'GPU'

def setup():
    bloom()
    scene.render.engine='CYCLES'
    if not args.cpu:
        pref=bpy.context.preferences.addons['cycles'].preferences
        pref.compute_device_type='OPTIX'
        pref.refresh_devices()
        for item in pref.devices:
            item.use=item.type=='OPTIX'
        scene.cycles.device='GPU' if any(i.use for i in pref.devices) else 'CPU'
    scene.cycles.samples=args.samples
    scene.cycles.use_denoising=True
    scene.cycles.denoiser='OPTIX' if scene.cycles.device=='GPU' else 'OPENIMAGEDENOISE'
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=.08
    scene.cycles.max_bounces=4
    scene.cycles.diffuse_bounces=2
    scene.cycles.glossy_bounces=2
    scene.cycles.transparent_max_bounces=6
    scene.render.use_motion_blur=args.motion
    scene.render.motion_blur_shutter=.31
    scene.render.use_persistent_data=True
    scene.render.resolution_x=args.width
    scene.render.resolution_y=round(args.width*1.25)
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.compression=18
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=-.15
    scene.render.film_transparent=False
    scene.render.filepath="//frames/shot_"

print("Stage assembled",len(bpy.data.objects),"objects",flush=True)
setup()
for t in (range(-1,length+2) if args.save or args.all else [f-1 for f in sorted(args.frames)]):
    act(t)
print("Keying complete",flush=True)
for name,f in [('Places',1),('Knot',25),('Oh!',41),('The reach',62),('Hat',75),('Bow',98),('Thank you',137)]:
    scene.timeline_markers.new(name,frame=f)
scene.frame_set(1)
if args.save:
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.region_3d.view_perspective='CAMERA'
            area.spaces.active.overlay.show_overlays=False
            area.spaces.active.shading.color_type='MATERIAL'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"The Bow.blend"),compress=True)
for f in (range(1,length+1) if args.all else args.frames):
    scene.frame_set(f)
    scene.render.filepath=str(OUT/f"shot_{f:04}.png")
    bpy.ops.render.render(write_still=True)
    print("Completed",f,flush=True)
