"""Practice tabs for the tab reader, drawn by us: any font, color, size and layout, then spoiled like video, then straightened like the real ones.
draw(rng, fonts) -> rows [n, 40, W] uint8 (one per string, 20 px between strings, the string in the middle) and per string [(x, class, ghost)].
Classes: 0-24 frets, 25 = x (muted)."""
import glob,io,sys,numpy as np; from PIL import Image,ImageDraw,ImageFont; from scipy.ndimage import map_coordinates,uniform_filter,gaussian_filter
import os
D=os.path.dirname(os.path.abspath(__file__))+'/'; SP=20; W=640
SYS=[f'/usr/share/fonts/truetype/liberation/Liberation{a}-{b}.ttf' for a in('Sans','Serif','Mono') for b in('Regular','Bold','Italic')]+['/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf','/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf']+glob.glob('/usr/share/fonts/truetype/dejavu/DejaVuSans*.ttf')+glob.glob('/usr/share/fonts/truetype/freefont/FreeS*.ttf')+[f'/usr/share/fonts/opentype/inter/Inter-{b}.otf' for b in('Regular','Bold','Light','SemiBold')]+glob.glob('/usr/share/fonts/truetype/crosextra/C*-*.ttf')+glob.glob('/usr/share/fonts/opentype/tlwg/Loma*.otf')
ALL=sorted(set(glob.glob(D+'fonts/*.ttf')+[f for f in SYS if __import__('os').path.exists(f)]))
HELD=[f for f in ALL if any(k in f for k in('Exo2','Lora','PT_Sans','Overpass','Carlito','ComicNeue','CourierPrime','DMSans','Teko','Fjalla','Loma','Caladea'))]; TRAIN=[f for f in ALL if f not in HELD]
_c={}
def font(rng,fonts,px):
    f=fonts[rng.integers(len(fonts))]; k=(f,int(px),int(rng.integers(4)))
    if k not in _c:
        t=ImageFont.truetype(f,int(px))
        try:
            ax=t.get_variation_axes(); v=[a['default'] for a in ax]
            for i,a in enumerate(ax):
                if a['maximum']>=600 and a['minimum']>=100: v[i]=[400,500,700,min(900,a['maximum'])][k[2]]; v[i]=max(a['minimum'],min(a['maximum'],v[i]))
            t.set_variation_by_axes(v)
        except Exception: pass
        if len(_c)>1500: _c.clear()
        _c[k]=t
    return _c[k]
def bg(rng,h,w,dark):
    base=rng.uniform(0,70) if dark else rng.uniform(190,255); r=rng.random()
    if r<.5: return np.full((h,w),base,np.float32)
    z=rng.standard_normal((max(2,h//int(rng.integers(12,60))+2),max(2,w//int(rng.integers(12,80))+2))); z=np.asarray(Image.fromarray(z.astype(np.float32)).resize((w,h),Image.BICUBIC)); amp=rng.uniform(4,28 if r<.85 else 55); 
    return np.clip(base+z*amp,0,255).astype(np.float32)
def draw(rng,fonts):
    n=int(rng.choice([6,6,6,6,6,6,4,5,7,8])); s=float(rng.uniform(9,17) if rng.random()<.3 else np.exp(rng.uniform(np.log(9),np.log(46)))); ss=2 if s<26 else 1; u=s*ss; up=rng.uniform(1.6,3.2); H=int((n-1+up+rng.uniform(1.6,3))*u); w=int((W/SP+3)*u); y0=up*u
    dark=rng.random()<.55; I=Image.fromarray(bg(rng,H,w,dark)); d=ImageDraw.Draw(I); hi=(lambda a,b:rng.uniform(a,b)) ; ink=hi(170,255) if dark else hi(0,95); lin=(ink*rng.uniform(.25,1)+(20 if dark else 235)*(1-0)) if False else None
    B=float(np.mean(I)); lin=B+(ink-B)*rng.uniform(.18,1); lw=max(1,int(round(u*rng.uniform(.02,.11)))); ys=[y0+k*u for k in range(n)]
    x_l,x_r=(rng.uniform(0,3)*u,w-rng.uniform(0,3)*u) if rng.random()<.5 else (0,w)
    if rng.random()<.96:
        for y in ys: d.line([(x_l,y),(x_r,y)],fill=lin,width=lw)
    fh=rng.uniform(.5,1.12); F=font(rng,fonts,max(5,fh*u*1.36)); small=font(rng,fonts,max(5,fh*u*rng.uniform(.75,1.0))); mono=font(rng,fonts,max(5,rng.uniform(.6,1.1)*u))
    gap=rng.choice(['clear','none','box','circle'],p=[.5,.3,.12,.08]); numc=ink if rng.random()<.7 else B+(ink-B)*rng.uniform(.6,1); wide=rng.uniform(1.0,3.4); lab=[[] for _ in range(n)]
    def put(k,x,txt,f,c,cls,ghost=False):
        l,t,r,b=d.textbbox((0,0),txt,font=f); tw,th=r-l,b-t; X,Y=x-tw/2-l,ys[k]-th/2-t+rng.normal(0,.02)*u; p=u*rng.uniform(.02,.14)
        if gap=='clear': 
            a=I.crop((int(x-tw/2-p),int(ys[k]-lw*2-1),int(x+tw/2+p),int(ys[k]+lw*2+2))); q=I.crop((a.width and int(x-tw/2-p),int(max(0,ys[k]-lw*2-4)),int(x+tw/2+p),int(max(1,ys[k]-lw*2-3)))); I.paste(q.resize(a.size) if q.height and q.width and a.width else a,(int(x-tw/2-p),int(ys[k]-lw*2-1)))
        elif gap in('box','circle'):
            z=(B if rng.random()<.5 else B+(ink-B)*rng.uniform(.15,.4)); R=max(tw,th)/2+p*1.5; d.ellipse([x-R,ys[k]-R,x+R,ys[k]+R],fill=z,outline=ink if gap=='circle' and rng.random()<.5 else None) if gap=='circle' else d.rectangle([x-tw/2-p,ys[k]-th/2-p,x+tw/2+p,ys[k]+th/2+p],fill=z)
        d.text((X,Y),txt,font=f,fill=c)
        if cls is not None: lab[k].append((x,cls,ghost))
        return tw
    def typed(k,x,parts):
        """5h7p5: one run of text from x on, on one baseline; parts = [(text, class or None)]"""
        sp=u*rng.uniform(0,.12); tw=[d.textlength(t,font=F) for t,_ in parts]; W0=sum(tw)+sp*(len(parts)-1); l,t,r,b=d.textbbox((0,0),'0',font=F,anchor='ls'); base=ys[k]-(t+b)/2
        if gap!='none':
            a=(int(x-u*.05),int(ys[k]-lw*2-1),int(x+W0+u*.05),int(ys[k]+lw*2+2)); q=I.crop((a[0],int(max(0,ys[k]-lw*2-4)),a[2],int(max(1,ys[k]-lw*2-3)))); q.width and q.height and I.paste(q.resize((a[2]-a[0],a[3]-a[1])),a[:2])
        for (txt,cls),v in zip(parts,tw):
            d.text((x,base),txt,font=F,fill=numc if cls is not None or rng.random()<.7 else B+(ink-B)*.7,anchor='ls')
            if cls is not None: lab[k].append((x+v/2,cls,False))
            x+=v+sp
        return x-sp
    x=rng.uniform(.2,2.5)*u
    if rng.random()<.3:      # TAB letters or string names
        r=rng.random()
        if r<.2: t=ImageFont.truetype(D+'fonts/Bravura.otf',max(8,int(u*(n-1)*.8))); d.text((x+u,(ys[0]+ys[-1])/2),chr(0xE06D),font=t,fill=ink,anchor='ls'); x+=u*3
        elif r<.55:
            t=font(rng,fonts,max(6,u*(n-1)/3*1.1)); [d.text((x,y0+k*u*(n-1)/3-u*.1),q,font=t,fill=ink) for k,q in enumerate('TAB')]; x+=u*2.4
        else: 
            [d.text((x,ys[k]),q,font=mono,fill=B+(ink-B)*rng.uniform(.4,1),anchor='mm') for k,q in enumerate(('eBGDAEBF' if rng.random()<.6 else 'EBGDAEBF')[:n])]; x+=u*1.8
    if rng.random()<.2:      # a time signature: big digits that are not frets
        if rng.random()<.5: t=ImageFont.truetype(D+'fonts/Bravura.otf',max(8,int(u*(n-1)*rng.uniform(.6,1.)))); [d.text((x+u,y0+u*(n-1)*q),chr(0xE080+int(rng.choice([2,3,4,4,4,6,8]))),font=t,fill=ink,anchor='ms') for q in(.25,.75)]
        else: t=font(rng,fonts,u*(n-1)*rng.uniform(.35,.6)); [d.text((x+u,y0+u*(n-1)*q),str(rng.choice([2,3,4,4,4,6,8])),font=t,fill=ink,anchor='mm') for q in(.25,.75)]
        x+=u*rng.uniform(1.8,2.8)
    hand=int(rng.integers(0,20)); last=None; nextbar=x+rng.uniform(6,18)*u; meas=int(rng.integers(1,99)); marks=rng.random()<.7; text=rng.random()<.25; rhythm=rng.random()<.3; chordy=rng.random()
    while x<w-u*.6:
        if x>nextbar:
            d.line([(x,ys[0]),(x,ys[-1])],fill=B+(ink-B)*rng.uniform(.5,1),width=max(1,int(u*rng.uniform(.04,.14)))); 
            if rng.random()<.5: meas+=1; d.text((x,ys[0]-u*rng.uniform(.6,1.1)),str(meas),font=small,fill=B+(ink-B)*rng.uniform(.3,1),anchor='mm')
            nextbar=x+rng.uniform(6,20)*u; x+=u*rng.uniform(.7,1.5); last=None; continue
        if rng.random()<.15: hand=int(np.clip(hand+rng.integers(-7,8),0,20))
        if text and rng.random()<.5:
            k=int(rng.integers(0,n)); f1=int(np.clip(hand+rng.integers(0,5),0,24)); P=[(str(f1),f1)]
            for _ in range(int(rng.choice([1,1,1,2,2,3]))): f1=int(np.clip(f1+rng.choice([-3,-2,-1,1,2,3]),0,24)); P+=[(str(rng.choice(['h','p','b','r','/','\\','s','h','p','^','H','P'])),None),(str(f1),f1)]
            if rng.random()<.25: P=P[:1] if rng.random()<.6 else P; P+=[('~'*int(rng.integers(2,7)),None)]
            x=typed(k,x,P)+u*rng.uniform(.5,2.2); last=None; continue
        if marks and rng.random()<.07:      # a small number that slides or hammers into the next one
            k=int(rng.integers(0,n)); f1=int(np.clip(hand+rng.integers(0,5),0,24)); f2=int(np.clip(f1+rng.choice([-5,-3,-2,-1,1,2,2,3,4,7]),0,24)); g=font(rng,fonts,max(5,fh*u*1.36*rng.uniform(.5,.75))); w1=put(k,x,str(f1),g,numc,f1); e=x+w1/2+u*rng.uniform(.05,.12); ln=u*rng.uniform(.2,.7); h=u*rng.uniform(.12,.35)*(1 if f2>f1 else -1); col=B+(ink-B)*rng.uniform(.7,1)
            if rng.random()<.8: d.line([(e,ys[k]+h),(e+ln,ys[k]-h)],fill=col,width=max(1,int(u*rng.uniform(.04,.1))))
            else: d.arc([x-u*.1,ys[k]-u*.75,e+ln+u*.4,ys[k]+u*.1],180,360,fill=col,width=max(1,int(u*.05)))
            tt=str(f2); w2=d.textlength(tt,font=F); x=e+ln+u*rng.uniform(.03,.1)+w2/2; put(k,x,tt,F,numc,f2); last=(x,[(k,f2)],w2); x+=max(w2+u*rng.uniform(.25,.9),u*wide*rng.uniform(.6,1.6)); continue
        m=1 if rng.random()>chordy*.7 else int(rng.integers(2,n+1)); k0=int(rng.integers(0,n-m+1)); dead=rng.random()<.07; gh=rng.random()<.06; harm=rng.random()<.03; f,c=(small,numc*.9+B*.1) if rng.random()<.05 else (F,numc); c=B+(ink-B)*rng.uniform(.35,.6) if rng.random()<.06 else c; tw=0; cur=[]
        for k in range(k0,k0+m):
            if m>2 and rng.random()<.08: continue
            fr=25 if dead or rng.random()<.02 else 0 if rng.random()<.13 else int(np.clip(hand+rng.integers(0,5),0,24)); txt=(('x' if rng.random()<.4 else 'X') if fr==25 else str(fr)); txt=f'({txt})' if gh else f'<{txt}>' if fr<25 and harm else txt; tw=max(tw,put(k,x,txt,f,c,fr,gh)); cur.append((k,fr))
        if marks and last and cur and last[1] and rng.random()<.35:      # joined to the note before
            k,kk=cur[0][0],last[1][0][0]; a,b=last[0]+last[2]/2+u*.08,x-tw/2-u*.08; col=B+(ink-B)*rng.uniform(.6,1); lwm=max(1,int(u*rng.uniform(.03,.1)))
            if b-a>u*.12:
                r=rng.random()
                if r<.4: yy=ys[k]-u*rng.uniform(.45,.8); d.arc([a-u*.3,yy-u*.3,b+u*.3,yy+u*.5],180,360,fill=col,width=lwm); rng.random()<.6 and d.text(((a+b)/2,yy-u*rng.uniform(.5,1.2)),str(rng.choice(['H','P','h','p','sl.','T'])),font=small,fill=col,anchor='mm')
                elif r<.5: yy=ys[k]+u*rng.uniform(.4,.7); d.arc([a-u*.3,yy-u*.5,b+u*.3,yy+u*.3],0,180,fill=col,width=lwm)
                elif r<.8: q=u*rng.uniform(.15,.4)*rng.choice([-1,1]); d.line([(a,ys[kk]+q),(b,ys[k]-q)],fill=col,width=lwm)
                elif r<.92: d.text(((a+b)/2,ys[k]),str(rng.choice(['h','p','s','/','\\','b','r','~','H','P'])),font=small,fill=col,anchor='mm')
        if marks and cur and rng.random()<.08:      # a bend
            k=cur[0][0]; col=B+(ink-B)*rng.uniform(.6,1); X=x+tw/2+u*rng.uniform(.3,1); d.arc([x+tw/2-(X-x-tw/2),ys[k]-u*2,X,ys[k]],0,90,fill=col,width=max(1,int(u*.06))); top=ys[0]-u*rng.uniform(.3,1.2); d.line([(X,ys[k]-u),(X,top)],fill=col,width=max(1,int(u*.06))); d.polygon([(X-u*.15,top+u*.25),(X+u*.15,top+u*.25),(X,top)],fill=col); d.text((X,top-u*.4),str(rng.choice(['full','1/2','1','1 1/2','1/4'])),font=small,fill=col,anchor='mm')
        if marks and rng.random()<.05: X=np.arange(x+tw/2+u*.2,x+tw/2+u*rng.uniform(1,3),max(1,u*.05)); Y=(ys[0]-u*rng.uniform(.5,1.2) if rng.random()<.6 else (ys[cur[0][0]] if cur else ys[0]))+np.sin(X/u*rng.uniform(9,16))*u*.12; d.line(list(zip(X.tolist(),Y.tolist())),fill=ink,width=max(1,int(u*.07)))
        if rhythm and cur: yb=ys[-1]+u*rng.uniform(1.0,1.6); d.line([(x,ys[max(k for k,_ in cur)]+u*.6 if rng.random()<.5 else ys[-1]+u*.4),(x,yb)],fill=ink,width=max(1,int(u*.07))); rng.random()<.6 and d.line([(x,yb),(x+wide*u,yb)],fill=ink,width=max(1,int(u*.18)))
        last=(x,cur,tw); x+=max(tw+u*rng.uniform(.25,.9),u*wide*rng.uniform(.6,1.6))
        if rng.random()<.05: x+=u*rng.uniform(2,8)
    if rng.random()<.3: X=rng.uniform(0,w); d.line([(X,0),(X,H)],fill=B+(ink-B)*rng.uniform(.2,1),width=max(1,int(u*rng.uniform(.05,.25))))      # the sweeping line
    if rng.random()<.2: d.text((rng.uniform(0,w),rng.uniform(0,H)),''.join(rng.choice(list('@abcdefghijklmnopqrstuvwxyzABCDEF_ '),int(rng.integers(4,14)))),font=mono,fill=B+(ink-B)*rng.uniform(.3,1),anchor='mm')
    if ss>1: I=I.resize((w//ss,H//ss),Image.BOX)
    A=np.asarray(I,np.float32)
    if rng.random()<.25: X=int(rng.uniform(0,A.shape[1])); q=int(rng.uniform(2,12)*s); A=A.copy(); A[:,X:X+q]+=(ink-B)*rng.uniform(.05,.25)      # a lit measure
    if rng.random()<.6: A=gaussian_filter(A,rng.uniform(.2,1.1)*min(1.3,s/14))
    A=A+rng.normal(0,rng.uniform(0,5),A.shape); b=io.BytesIO(); Image.fromarray(np.clip(A,0,255).astype('u1')).save(b,'JPEG',quality=int(rng.integers(22,92))); A=np.asarray(Image.open(b),np.float32); s2=s*ss/ss
    # straightened as follow.py does it, with its small mistakes
    f=s*(1+rng.normal(0,.008))/SP; oy=y0/ss+rng.normal(0,.05)*s; ox=rng.uniform(0,1.5)*s; k=max(1,int(round(f))); g=uniform_filter(A,k) if k>1 else A; xs=ox+np.arange(W)*f; rows=[]; L=[]
    for q in range(n):
        yy=oy+q*s*(f*SP/s)+np.arange(-20,20)*f; rows.append(np.clip(map_coordinates(g,np.meshgrid(yy,xs,indexing='ij'),order=1,mode='nearest'),0,255).astype('u1')); L.append([((X/ss-ox)/f,c,gh) for X,c,gh in lab[q] if 3<(X/ss-ox)/f<W-3])
    return np.stack(rows),L
if __name__=='__main__':
    print(len(TRAIN),'fonts to practice on,',len(HELD),'kept for the test'); r=np.random.default_rng(int(sys.argv[1]) if len(sys.argv)>1 else 0); import time; t=time.time(); P=[]
    for i in range(9): R,L=draw(r,TRAIN); full=np.vstack([R[0][:20]]+[q[10:30] for q in R]+[R[-1][20:]])[:180]; P.append(np.pad(full,((0,180-full.shape[0]+6),(0,6))))
    print(round((time.time()-t)/9*1000),'ms each'); Image.fromarray(np.vstack([np.hstack(P[i:i+2]) for i in range(0,8,2)])).save(D+'drawn.png'); print(L[0][:5])
