"""Practice tabs for the mark reader: bows, slides, bends, waves and the letters over them, in many styles, with where each one is.
draw(rng, fonts) -> bands [n + HEAD, 64, W] uint8 (HEAD rows over the stave first, then one per string; 20 px between rows, the row in the middle)
and labels [n + HEAD, K, C] (0 no, 1 yes, 2 don't count) per 4 px."""
import io,sys,numpy as np; from PIL import Image,ImageDraw,ImageFont; from scipy.ndimage import map_coordinates,uniform_filter,gaussian_filter
import draw as D
SP,W=20,640; C=W//4; HEAD=4; BH=64; UP=HEAD+2
KINDS=['slur','slide_up','slide_down','bend','release','wave','h','p','s','b','r','t','full','half','more','quarter']; K=len(KINDS); ID={k:i for i,k in enumerate(KINDS)}
def score(rng,I,d,u,w,y0,ink,B,lin,lw):
    """a line of sheet music over the tab, often cut off at the top: notes with stems, beams and flags, ties, slurs, rests, signs"""
    q=u*rng.uniform(.45,.95); bot=y0-u*rng.uniform(1.6,6.8); c=B+(ink-B)*rng.uniform(.6,1); th=max(1,int(q*rng.uniform(.08,.16))); bt=q*rng.uniform(.35,.6); st=q*rng.uniform(2.6,3.6)
    for k in range(5): d.line([(0,bot-k*q),(w,bot-k*q)],fill=lin,width=lw)
    try: g=ImageFont.truetype(D.D+'fonts/Bravura.otf',max(8,int(4*q)))
    except OSError: g=None
    sign=lambda x,y,code:g and d.text((x,y),chr(code),font=g,fill=c,anchor='ls')
    def head(x,y,hollow):
        if hollow: d.ellipse([x-q*.6,y-q*.42,x+q*.6,y+q*.42],outline=c,width=max(1,int(q*.16)))
        else: d.ellipse([x-q*.6,y-q*.42,x+q*.6,y+q*.42],fill=c)
    x=rng.uniform(0,2)*u; step=u*rng.uniform(.9,2.6); down=rng.random()<.6
    while x<w:
        r=rng.random()
        if r<.12: sign(x,bot-2*q,int(rng.choice([0xE4E3,0xE4E4,0xE4E5,0xE4E6,0xE4E7]))); x+=step; continue
        if r<.17: d.line([(x,bot-4*q),(x,bot)],fill=c,width=th); x+=step*.7; continue
        m=int(rng.choice([1,2,2,4,4,4,3])); lev=int(rng.integers(-3,11)); dn=down if rng.random()<.85 else not down; N=[]
        for i in range(m):
            lev=int(np.clip(lev+rng.integers(-2,3),-5,12)); ys=[bot-lev*q/2]; rng.random()<.3 and ys.append(ys[0]-q*rng.choice([1,1.5,2,2.5,3])); N.append((x+i*step,ys))
        hollow=m==1 and rng.random()<.35
        for X,ys in N:
            for y in ys:
                head(X,y,hollow); rng.random()<.08 and sign(X-q*1.7,y,int(rng.choice([0xE260,0xE261,0xE262])))
        if dn: e0=max(max(ys) for _,ys in N)+st; X=lambda v:v-q*.55
        else: e0=min(min(ys) for _,ys in N)-st; X=lambda v:v+q*.55
        sl=rng.uniform(-.25,.25)*q if m>1 and rng.random()<.6 else 0; ey=lambda i:e0+sl*i; sgn=-1 if dn else 1
        for i,(v,ys) in enumerate(N): (m>1 or rng.random()<.9) and d.line([(X(v),min(ys) if dn else max(ys)),(X(v),ey(i))],fill=c,width=th)
        if m>1:
            for b in range(int(rng.choice([1,1,2,2,3]))): o=sgn*b*bt*1.7; d.polygon([(X(N[0][0]),ey(0)+o-bt/2),(X(N[-1][0]),ey(m-1)+o-bt/2),(X(N[-1][0]),ey(m-1)+o+bt/2),(X(N[0][0]),ey(0)+o+bt/2)],fill=c)
        elif rng.random()<.4 and not hollow: sign(X(N[0][0]),ey(0),0xE241 if dn else 0xE240)
        if rng.random()<.3:      # a tie or a slur
            a,b=N[0][0],N[-1][0] if m>1 and rng.random()<.6 else N[0][0]+step; y=(min(N[0][1])-q*.7) if dn else (max(N[0][1])+q*.7); t=np.linspace(0,1,20); d.line(list(zip(a+(b-a)*t,y-(1 if dn else -1)*q*rng.uniform(.5,1.2)*4*t*(1-t))),fill=c,width=max(1,int(q*.13)))
        x=N[-1][0]+step*rng.uniform(.8,1.6)
def draw(rng,fonts):
    n=int(rng.choice([6,6,6,6,6,6,6,4,5,7])); s=float(rng.uniform(9,17) if rng.random()<.35 else np.exp(rng.uniform(np.log(9),np.log(46)))); ss=2 if s<26 else 1; u=s*ss; H=int((n-1+UP+2)*u); w=int((W/SP+3)*u); y0=UP*u; dark=rng.random()<.55
    I=Image.fromarray(D.bg(rng,H,w,dark)); d=ImageDraw.Draw(I); ink=rng.uniform(170,255) if dark else rng.uniform(0,95); B=float(np.mean(I)); mix=lambda a,b:B+(ink-B)*rng.uniform(a,b); lin=mix(.18,1); lw=max(1,int(round(u*rng.uniform(.02,.1)))); ys=[y0+k*u for k in range(n)]; M=[]      # M: (row, kind, x1, x2)
    for y in ys: d.line([(0,y),(w,y)],fill=lin,width=lw)
    fh=rng.uniform(.5,1.1); F=D.font(rng,fonts,max(5,fh*u*1.36)); small=D.font(rng,fonts,max(5,fh*u*rng.uniform(.7,1.15))); chord=D.font(rng,fonts,max(5,u*rng.uniform(.7,1.4))); gap=rng.random()<.75; numc=mix(.75,1); mk=mix(.55,1); mw=max(1,int(round(u*rng.uniform(.03,.11))))
    style=dict(text=rng.random()<.33, slur=rng.random(), below=rng.choice([0,0,0,.2,1]), letter=rng.choice(['near','high','none'],p=[.35,.4,.25]), ly=rng.uniform(.8,2.6), bend=rng.choice(['curve','small','straight','box'],p=[.55,.2,.15,.1]), by=rng.uniform(.4,3.0), wave=rng.choice(['sin','zig','tilde','thick','pen','pen']), wy=rng.uniform(.6,4.2), slide=rng.uniform(.12,.42), up=rng.random()<.8, slim=rng.random()<.3, stems=rng.random()<.25, big=rng.uniform(.12,.2) if rng.random()<.6 else rng.uniform(.2,.34))
    # what stands over the tab and means nothing here
    if rng.random()<.4: score(rng,I,d,u,w,y0,ink,B,lin,lw)      # sheet music
    # names, titles and other words over the tab; often cut off at the edge
    WORDS=['guitar','solo','cover','tab','tabs','by','the','lead','part','verse','chorus','bridge','lesson','song','standard','tuning','drop','tempo','bpm','half','full','step','down','slow','practice','subscribe','follow','link','bio','how','to','play','shape','happy','hands','sheep','riff','easy','hard','level','capo','fret','rhythm','intro','outro']
    if rng.random()<.4:
        for _ in range(int(rng.integers(1,4))):
            r=rng.random(); T=' '.join(str(rng.choice(WORDS)) for _ in range(int(rng.integers(1,5))))
            if r<.35: T='@'+''.join(rng.choice(list('abcdefghijklmnopqrstuvwxyz_0123456789._'),int(rng.integers(4,13))))
            T=T.upper() if rng.random()<.4 else T.title() if rng.random()<.5 else T; ft=D.font(rng,fonts,max(6,u*rng.uniform(.7,2.6))); d.text((rng.uniform(-3,.95*w/u)*u,y0-u*rng.uniform(1.6,HEAD+2.4)),T,font=ft,fill=mix(.25,1),anchor='mm' if rng.random()<.5 else 'lm')
    if rng.random()<.15:      # P.M. - - - -|
        x=rng.uniform(0,w*.8); y=y0-u*rng.uniform(.8,3.5); f=D.font(rng,fonts,max(5,u*rng.uniform(.6,1.1))); T=str(rng.choice(['P.M.','PM','let ring','harm.','w/ bar','rit.'])); d.text((x,y),T,font=f,fill=mk,anchor='lm'); x+=d.textlength(T,font=f)+u*.2; st=u*rng.uniform(.25,.8); e=x+u*rng.uniform(1,10)
        while x<e: d.line([(x,y),(x+st*.55,y)],fill=mk,width=mw); x+=st
        rng.random()<.6 and d.line([(x,y-u*.25),(x,y+u*.25)],fill=mk,width=mw)
    if rng.random()<.12:      # triplets
        for _ in range(int(rng.integers(1,5))): x=rng.uniform(0,w); q=u*rng.uniform(.8,2); y=y0-u*rng.uniform(.9,3.4); d.text((x,y),str(rng.choice(['3','3','6','5'])),font=D.font(rng,fonts,max(5,u*rng.uniform(.5,.9))),fill=mk,anchor='mm'); rng.random()<.6 and [d.line(P,fill=mk,width=mw) for P in([(x-q,y+u*.25),(x-q,y),(x-u*.4,y)],[(x+u*.4,y),(x+q,y),(x+q,y+u*.25)])]
    def put(k,x,txt,f,c):
        l,t,r,b=d.textbbox((0,0),txt,font=f); tw,th=r-l,b-t
        if gap and 0<=k<n: a=I.crop((int(x-tw/2-u*.06),int(ys[k]-lw*2-4),int(x+tw/2+u*.06),int(max(1,ys[k]-lw*2-3)))); q=(int(tw+u*.12),lw*4+3); a.width and a.height and I.paste(a.resize(q),(int(x-tw/2-u*.06),int(ys[k]-lw*2-1)))
        d.text((x-tw/2-l,(ys[k] if isinstance(k,(int,np.integer)) else k)-th/2-t),txt,font=f,fill=c); return tw
    def above(y,txt,f,x,kind=None,c=None):
        """a text over the stave, its middle at y"""
        l,t,r,b=d.textbbox((0,0),txt,font=f); tw=r-l; d.text((x-tw/2-l,y-(b-t)/2-t),txt,font=f,fill=mk if c is None else c); row=(y-y0)/u
        if kind:
            for q in range(-HEAD,n):
                if abs(row-q)<=.6: M.append((q,kind,x-tw/2,x+tw/2,abs(row-q)<=.42))
        return tw
    def bow(a,b,y,h,thick):
        """a bow from a to b, h high (down when negative); thick in the middle like a printed slur, or an even line"""
        t=np.linspace(0,1,max(8,int((b-a)/2))); X=a+(b-a)*t; Y=y-h*4*t*(1-t) if style['slur']<.7 else y-h*np.sin(np.pi*t)**.7
        if thick: e=mw*rng.uniform(.5,1.2)*np.sin(np.pi*t); d.polygon(list(zip(X,Y-e))+list(zip(X[::-1],(Y+e)[::-1])),fill=mk); d.line(list(zip(X,Y)),fill=mk,width=1)
        else: d.line(list(zip(X,Y)),fill=mk,width=mw)
    def head(x,y,dy,op):
        q=u*style['big']; P=[(x-q,y+dy*q*1.6),(x,y),(x+q,y+dy*q*1.6)]; d.line(P,fill=mk,width=mw) if op else d.polygon(P,fill=mk)
    def wave(a,b,y,row,kind='wave'):
        per=u*rng.uniform(.22,.6); amp=u*rng.uniform(.07,.2); X=np.arange(a,b,max(1,u*.04)); th=mw
        if len(X)<4: return
        ph=(X-a)/per; Y=y+amp*(np.sin(2*np.pi*ph) if style['wave']!='zig' else 2*np.abs(2*(ph%1)-1)-1)
        if style['wave']=='tilde': f=D.font(rng,fonts,max(6,u*1.3)); tw=max(1,d.textlength('~',font=f)); [d.text((a+i*tw,y),'~',font=f,fill=mk,anchor='lm') for i in range(max(1,int((b-a)/tw)))]
        elif style['wave']=='pen': h=max(1,u*rng.uniform(.05,.12)); d.polygon(list(zip(X.tolist(),(Y-h).tolist()))+list(zip(X.tolist()[::-1],(Y+h).tolist()[::-1])),fill=mk)
        else:
            if style['wave']=='thick': th=max(2,int(u*rng.uniform(.1,.17)))
            d.line(list(zip(X.tolist(),Y.tolist())),fill=mk,width=th)
        for q in range(-HEAD,n):
            if abs((y-y0)/u-q)<=.6: M.append((q,kind,a,b,abs((y-y0)/u-q)<=.42))
    op=rng.random()<.3; thick=rng.random()<.5; x=rng.uniform(.3,3)*u; hand=int(rng.integers(0,20)); nextbar=x+rng.uniform(5,16)*u; prev={}; meas=int(rng.integers(1,99)); wide=rng.uniform(1.,3.); nm=rng.random()<.6; busy=rng.uniform(.25,.75)
    hx=0      # letters over the stave don't run into each other
    while x<w-u*.5:
        if x>nextbar:
            d.line([(x,ys[0]),(x,ys[-1])],fill=mix(.5,1),width=max(1,int(u*rng.uniform(.04,.12)))); meas+=1; nm and above(y0-u*rng.uniform(.5,.9),str(meas),small,x,None,mix(.25,1)); nextbar=x+rng.uniform(5,18)*u; x+=u*rng.uniform(.6,1.4); prev={k:(*v[:2],True) for k,v in prev.items()}; continue
        if rng.random()<.12: hand=int(np.clip(hand+rng.integers(-7,8),0,20))
        if rng.random()<.05 and x>hx: above(y0-u*rng.uniform(1.2,5.2),str(rng.choice(['Am7','G','F#m','C/E','Dm7','E5','Bb','N.C.','P.M.','let ring','harm.','A.H.','D','B7','Em','Asus4','Intro','x2','Solo'])),chord,x,None,mix(.5,1))
        # the next note(s)
        m=1 if rng.random()<.8 else int(rng.integers(2,min(4,n)+1)); k0=int(rng.integers(0,n-m+1)); k=k0
        if prev and rng.random()<busy+.15: k0=int(np.clip(list(prev)[0],0,n-m)); k=k0
        fr=int(np.clip(hand+rng.integers(0,5),0,24)); P=prev.get(k0); join=None
        if P and rng.random()<busy: join=rng.choice(['slur','slide','both','tie','letter'],p=[.45,.25,.12,.1,.08] if not style['text'] else [.35,.25,.05,.05,.3])
        if join=='tie': fr=P[1]
        elif join and fr==P[1]: fr=int(np.clip(fr+rng.choice([-3,-2,-1,1,2,3]),0,24))
        rise=P and fr>P[1]; txt=f'({fr})' if join=='tie' and rng.random()<.7 or rng.random()<.03 else str(fr); tw=d.textlength(txt,font=F)
        if join and style['text']:      # 5h7, 7/9, 7b9
            a=P[0]; ch,kind={'slur':(('h','h') if rise else ('p','p')),'both':(('/','slide_up') if rise else ('\\','slide_down')),'slide':((('/','slide_up') if rise else ('\\','slide_down')) if rng.random()<.8 else ('s','s')),'letter':(('b','b') if rise else ('r','r')),'tie':('h','h')}[join]
            if join!='tie':
                if ch in 'hp' and rng.random()<.2: ch=ch.upper() if rng.random()<.7 else '^'
                f=F if rng.random()<.6 else small; cw=d.textlength(ch,font=f); g=u*rng.uniform(.02,.25); X=a+g+cw/2; put(k0,X,ch,f,mk if rng.random()<.5 else numc); M.append((k0,kind,X-cw/2,X+cw/2,True)); x=X+cw/2+g+tw/2; join=None
        elif join:
            x=max(x,P[0]+u*rng.uniform(.18,.5)+tw/2)
        cur={}
        for q in range(k0,k0+m):
            f2=fr if q==k0 else int(np.clip(hand+rng.integers(0,5),0,24)); t2=txt if q==k0 else str(f2); 
            if rng.random()<.04: t2='x' if rng.random()<.5 else 'X'
            w2=put(q,x,t2,F,numc); cur[q]=(x+w2/2,f2,False,x-w2/2,w2)
        if join:
            a=P[0]; b=cur[k0][3]; g=b-a; pw=P[4] if len(P)>4 else tw
            if join in('slur','both','tie') and g>0:
                on=rng.random()<.45; x1,x2=(a-pw*rng.uniform(.1,.6),b+cur[k0][4]*rng.uniform(.1,.6)) if on or g<u*.5 else (a+u*rng.uniform(.02,.12),b-u*rng.uniform(.02,.12)); dn=rng.random()<style['below']; hh=u*rng.uniform(.18,.5)*(-1 if dn else 1); off=u*(fh*.5+rng.uniform(.0,.18)) if on or g<u*.5 else u*rng.uniform(.05,fh*.45); bow(x1,x2,ys[k0]+(off if dn else -off),hh,thick); M.append((k0,'slur',x1,x2,True))
                if join!='tie' and style['letter']!='none' and rng.random()<.9:
                    if join=='both': L,kd=str(rng.choice(['sl.','sl','S','s','slide'])),'s'
                    else: L,kd=(str(rng.choice(['H','H','h','HO'])),'h') if rise else (str(rng.choice(['P','P','p','PO'])),'p')
                    if rng.random()<.2: L,kd=str(rng.choice(['T','T','t','tap'])),'t'
                    X=(x1+x2)/2; y=(ys[k0]-off-abs(hh)-u*rng.uniform(.35,.6)) if style['letter']=='near' and not dn else y0-u*style['ly']; X>hx and above(y,L,small,X,kd); hx=X+u*1.0
            if join in('slide','both') and g>u*.1:
                e=min(g*.12,u*.2); q=u*style['slide']*(1 if rise else -1); up=rise
                if not style['up'] and rng.random()<.3: q,up=u*style['slide'],True
                for j in ([k0] if rng.random()<.6 else [j for j in cur if j in prev]): pa,pb=prev[j][0]+e,cur[j][3]-e; pb-pa>u*.08 and (d.line([(pa,ys[j]+q),(pb,ys[j]-q)],fill=mk,width=mw),M.append((j,'slide_up' if up else 'slide_down',pa,pb,True)))
                if join=='slide' and style['letter']!='none' and rng.random()<.6: X=(a+b)/2; X>hx and above(y0-u*style['ly'],str(rng.choice(['sl.','sl','S','s'])),small,X,'s'); hx=X+u
            if join=='letter' and style['letter']!='none': X=(a+b)/2; L,kd=[('H','h'),('P','p'),('sl.','s'),('T','t')][int(rng.integers(4))]; X>hx and above(y0-u*style['ly'],L,small,X,kd); hx=X+u
        if style['stems']: q=max(cur); sx=(cur[q][0]+cur[q][3])/2; d.line([(sx,ys[q]+u*.55),(sx,ys[-1]+u*1.9)],fill=mk,width=max(1,int(u*.08)))
        x=max(v[0] for v in cur.values()); last=x; right=x
        r=rng.random()
        if r<.16:      # a bend
            j=int(rng.choice(list(cur))); a=cur[j][0]+u*rng.uniform(.02,.12); st=style['bend']; slim=rng.random()<(.7 if style['slim'] else .08); X=a+u*(rng.uniform(.03,.3) if slim else rng.uniform(.25,.6) if st=='small' else rng.uniform(.4,3.2) if rng.random()<.6 else rng.uniform(.3,1)); top=ys[j]-u*rng.uniform(.9,1.7) if st=='small' else y0-u*style['by']*rng.uniform(.9,1.1); ya=ys[j]-u*rng.uniform(-.05,.3)
            if top>ya-u*.7: top=ya-u*.8
            t=np.linspace(0,1,40)
            if st=='straight': pts=[(a,ya),(X,ya),(X,top)] if rng.random()<.5 else [(a,ya),(X,top)]
            else: pts=list(zip(a+(X-a)*(np.sin(t*np.pi/2)**rng.uniform(.8,1.4)),ya+(top-ya)*(1-np.cos(t*np.pi/2))**rng.uniform(.8,1.5)))
            d.line(pts,fill=mk,width=mw); head(X,top,1,op); M.append((j,'bend',a,X+u*.1,True)); right=max(right,X)
            if st!='small' and rng.random()<.85:
                L,kd=[('full','full'),('Full','full'),('1','full'),('1/2','half'),('\u00bd','half'),('1 1/2','more'),('2','more'),('1/4','quarter'),('1\u00bd','more')][int(rng.choice(9,p=[.33,.1,.09,.2,.05,.07,.04,.1,.02]))]; tw3=above(top-u*rng.uniform(.4,.7),L,small,X,kd); hx=max(hx,X+tw3/2)
            if rng.random()<(.5 if slim else .35):      # and back down
                X2=X+u*(rng.uniform(.06,.4) if slim else rng.uniform(.4,1.8)); yb=ys[j]-u*rng.uniform(.1,.6); xs=X+(X2-X)*np.sin(t*np.pi/2); yy=top+(yb-top)*(1-np.cos(t*np.pi/2)); d.line(list(zip(xs,yy)),fill=mk,width=mw); head(X2,yb,-1,op); M.append((j,'release',X,X2+u*.1,True)); right=max(right,X2)
                if rng.random()<.6: g2=u*rng.uniform(.1,.3); w3=put(j,X2+g2+tw/2,f'({cur[j][1]})' if rng.random()<.5 else str(cur[j][1]),F,numc); right=X2+g2+tw/2+w3/2; cur={j:(right,cur[j][1],False,right-w3,w3)}
        elif r<.19: j=int(rng.choice(list(cur))); X=(cur[j][0]+cur[j][3])/2; top=y0-u*style['by']; ya=ys[j]-u*fh*.6; top<ya-u*.5 and (d.line([(X,ya),(X,top)],fill=mk,width=mw),head(X,top,1,op),M.append((j,'bend',X-u*.15,X+u*.15,True)),above(top-u*.5,'full',small,X,'full'))      # bent before it is picked
        elif r<.3:      # vibrato
            a=(cur[k0][0]+cur[k0][3])/2-u*.2
            if rng.random()<.72: b=a+u*(rng.uniform(.8,9) if rng.random()<.7 else rng.uniform(.4,1.2)); wave(a,b,y0-u*style['wy'],None); hx=max(hx,b if abs(style['wy']-style['ly'])<.8 else hx)
            else: b=cur[k0][0]+u*rng.uniform(.6,3); wave(cur[k0][0]+u*.08,b,ys[k0]+u*rng.uniform(-.12,.12),k0); right=max(right,b); cur={}
        elif r<.35: j=k0; a=cur[j][0]+u*.05; b=a+u*rng.uniform(.6,3); dn=rng.random()<max(.3,style['below']); bow(a,b,ys[j]+u*(.1 if dn else -.1),u*rng.uniform(.15,.4)*(-1 if dn else 1),thick); M.append((j,'slur',a,b,True)); right=b      # held on, to nothing
        prev=cur; x=max(right+u*rng.uniform(.3,.9),last+u*wide*rng.uniform(.5,1.7))
        if rng.random()<.04: x+=u*rng.uniform(2,7); prev={}
    if rng.random()<.25: X=rng.uniform(0,w); d.line([(X,y0-u*rng.uniform(0,2)),(X,H)],fill=mix(.2,1),width=max(1,int(u*rng.uniform(.05,.2))))
    if rng.random()<.2: xx=rng.uniform(0,2)*u; st=u*rng.uniform(1,3); [d.line([(xx+i*st,ys[-1]+u*.4),(xx+i*st,ys[-1]+u*1.4)],fill=mk,width=max(1,int(u*.06))) for i in range(int(w/st))]
    if rng.random()<.2: d.text((rng.uniform(0,w),rng.uniform(0,H)),''.join(rng.choice(list('@abcdefghijklmnopqrstuvwxyzABCDEF_ '),int(rng.integers(4,14)))),font=chord,fill=mix(.3,1),anchor='mm')
    if ss>1: I=I.resize((w//ss,H//ss),Image.BOX)
    A=np.asarray(I,np.float32)
    if rng.random()<.6: A=gaussian_filter(A,rng.uniform(.2,1.1)*min(1.3,s/14))
    A=A+rng.normal(0,rng.uniform(0,5),A.shape); b=io.BytesIO(); Image.fromarray(np.clip(A,0,255).astype('u1')).save(b,'JPEG',quality=int(rng.integers(22,92))); A=np.asarray(Image.open(b),np.float32)
    f=s*(1+rng.normal(0,.008))/SP; oy=y0/ss+rng.normal(0,.05)*s; ox=rng.uniform(0,1.5)*s; k=max(1,int(round(f))); g=uniform_filter(A,k) if k>1 else A; xs=ox+np.arange(W)*f; R=[]; Y=np.zeros((n+HEAD,K,C),np.uint8); im=lambda X:(X/ss-ox)/f/4
    for q in range(-HEAD,n): yy=oy+q*s*(f*SP/s)+np.arange(-BH//2,BH//2)*f; R.append(np.clip(map_coordinates(g,np.meshgrid(yy,xs,indexing='ij'),order=1,mode='nearest'),0,255).astype('u1'))
    for row,kind,a,b,sure in M:
        a,b=im(a),im(b); i,j=int(np.floor(a)),int(np.ceil(b)); 
        if j<=0 or i>=C: continue
        L=Y[row+HEAD,ID[kind]]; m0,m1=max(0,i),min(C,j); seg=L[m0:m1]; seg[seg!=1]=1 if sure else 2
        if sure and b-a>3:      # the very ends don't count
            for e in(i,j-1):
                if 0<=e<C: L[e]=2
    return np.stack(R),Y
if __name__=='__main__':
    import time; r=np.random.default_rng(int(sys.argv[1]) if len(sys.argv)>1 else 0); t=time.time(); P=[]; col={'slur':(255,80,80),'slide_up':(80,220,80),'slide_down':(80,220,80),'bend':(90,140,255),'release':(255,120,255),'wave':(255,200,0)}
    for i in range(6):
        R,Y=draw(r,D.TRAIN); full=np.vstack([R[0][:22]]+[q[22:42] for q in R]+[R[-1][42:]]); J=Image.fromarray(full).convert('RGB'); d=ImageDraw.Draw(J); f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',9)
        for q in range(len(R)):
            for c in range(K):
                on=np.flatnonzero(Y[q,c]==1)
                for g in np.split(on,np.flatnonzero(np.diff(on)>1)+1) if len(on) else []: y=22+q*20+10+((c%3)-1)*3+7; d.line([(g[0]*4,y),(g[-1]*4+3,y)],fill=col.get(KINDS[c],(0,220,220)),width=2); d.text((g[0]*4,y-3),KINDS[c],font=f,fill=col.get(KINDS[c],(0,220,220)))
        P.append(J)
    print(round((time.time()-t)/6*1000),'ms each'); X=Image.new('RGB',(W*2+8,sum(max(P[i].height,P[i+1].height)+6 for i in(0,2,4)))); y=0
    for i in(0,2,4): X.paste(P[i],(0,y)); X.paste(P[i+1],(W+8,y)); y+=max(P[i].height,P[i+1].height)+6
    X.save('marks.png')
