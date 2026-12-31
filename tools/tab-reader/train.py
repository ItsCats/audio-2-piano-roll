"""Trains the number reader on tabs that draw.py makes while it goes. python train.py <rounds of 2,500 tabs> <out.pt> [start.pt] [first seed]
Before: python data.py held 300 900000 (the test set: fonts it never practices on)."""
import sys,time,subprocess,os,numpy as np,torch,torch.nn as nn; torch.set_num_threads(4); torch.manual_seed(0)
N=27      # 0 = nothing, 1-25 = frets 0-24, 26 = x
class Net(nn.Module):
    def __init__(s,a=24,b=32,c=48,d=64,e=96):
        super().__init__(); cb=lambda i,o,k,st=1,p=None:nn.Sequential(nn.Conv2d(i,o,k,st,p if p is not None else (k//2 if isinstance(k,int) else tuple(q//2 for q in k)),bias=False),nn.BatchNorm2d(o),nn.ReLU())
        s.f=nn.Sequential(cb(1,a,5,2),cb(a,b,3),cb(b,c,3,2),cb(c,d,3),cb(d,d,3,(2,1)),cb(d,e,5,1,(0,2)),cb(e,e,(1,5)),cb(e,e,(1,5))); s.o=nn.Conv2d(e,N+1,1)
    def forward(s,x): return s.o(s.f(x))[:,:,0]      # [B, 28, W/4]
def targets(y):
    t=np.where(y==255,0,y.astype(int)+1); near=np.zeros(y.shape,bool); near[:,1:]|=y[:,:-1]!=255; near[:,:-1]|=y[:,1:]!=255; t[near&(y==255)]=-100; return t
def peaks(P,thr=.5):
    """P [27, C] probabilities -> [(column, class, sure)]"""
    q=1-P[0]; m=np.convolve(q,[1,1,1],'same'); out=[]; k=np.argsort(-m); used=np.zeros(len(q),bool)
    for j in k:
        if m[j]<thr: break
        if used[max(0,j-2):j+3].any(): continue
        w=P[1:,max(0,j-1):j+2].sum(1); c=int(np.argmax(w)); s=float(w[c]); 
        if s>=thr: out.append((float((np.arange(max(0,j-1),min(len(q),j+2))*q[max(0,j-1):j+2]).sum()/(q[max(0,j-1):j+2].sum()+1e-9)),c,min(1,s))); used[max(0,j-1):j+2]=True
    return sorted(out)
def score(net,f,thr=.5,n=600):
    z=np.load(f); X,Y=z['x'][:n],z['y'][:n]; tp=fp=fn=wrong=0
    with torch.no_grad():
        for i in range(0,len(X),64):
            O=net(torch.tensor(X[i:i+64]).float()[:,None]/31); P=torch.softmax(O[:,:N],1).numpy()
            for p,y in zip(P,Y[i:i+64]):
                T=[(j,int(y[j])) for j in np.flatnonzero(y!=255)]; E=peaks(p,thr); u=set()
                for j,c in T:
                    h=[(abs(e[0]-j),k) for k,e in enumerate(E) if k not in u and abs(e[0]-j)<=2]
                    if not h: fn+=1; continue
                    k=min(h)[1]; u.add(k); 
                    if E[k][1]==c: tp+=1
                    else: wrong+=1
                fp+=len(E)-len(u)
    t=tp+fn+wrong; return dict(found_right=round(tp/t,4),wrong_number=round(wrong/t,4),missed=round(fn/t,4),extra=round(fp/t,4))
if __name__=='__main__':
    shards=int(sys.argv[1]); out=sys.argv[2]; net=Net(); 
    if len(sys.argv)>3: net.load_state_dict(torch.load(sys.argv[3]))
    print(sum(p.numel() for p in net.parameters()),'numbers',flush=True); opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=1e-3); B=64; per=2500*6//B+1; sch=torch.optim.lr_scheduler.OneCycleLR(opt,3e-3,total_steps=shards*(per+40),pct_start=.1); w=torch.ones(N); w[0]=.35; base=int(sys.argv[4]) if len(sys.argv)>4 else 100000; t0=time.time()
    gen=lambda k:subprocess.Popen([sys.executable,'data.py','train','2500',str(base+k*10000)],env={**os.environ,'OMP_NUM_THREADS':'1'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    nxt=gen(0)
    for s in range(shards):
        nxt.wait(); f=f'd_train_{base+s*10000}.npz'; z=np.load(f); X,T,G=z['x'],targets(z['y']),z['g']; os.remove(f)
        if s+1<shards: nxt=gen(s+1)
        net.train(); ix=np.random.permutation(len(X)); L=[]
        for i in range(0,len(ix)-B,B):
            j=np.sort(ix[i:i+B]); x=torch.tensor(X[j]).float()[:,None]/31; x=x*(1 if np.random.rand()<.5 else -1); O=net(x); t=torch.tensor(T[j]); l=nn.functional.cross_entropy(O[:,:N],t,weight=w,ignore_index=-100); m=t>0; l=l+.2*nn.functional.binary_cross_entropy_with_logits(O[:,N][m],torch.tensor(G[j]).float()[m]); opt.zero_grad(); l.backward(); opt.step(); sch.step() if sch.last_epoch<sch.total_steps-1 else None; L.append(float(l))
        net.eval(); print(s+1,'of',shards,round(np.mean(L[-60:]),4),'| fonts it never saw:',score(net,'d_held_900000.npz'),round(time.time()-t0),'s',flush=True); torch.save(net.state_dict(),out)
