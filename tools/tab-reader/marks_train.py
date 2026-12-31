"""Trains the mark reader on tabs that marks.py makes while it goes. python marks_train.py <rounds of 1,500 tabs> <out.pt> [start.pt or -] [first seed]
Before: python marks_data.py held 330 970000 (the test set: fonts it never practices on). It prints recall/precision per kind."""
import sys,os,time,subprocess,numpy as np,torch,torch.nn as nn; from marks import KINDS,K
torch.manual_seed(0); np.random.seed(0)
class Net(nn.Module):
    def __init__(s,c=(16,32,48,64,96)):
        super().__init__(); cb=lambda i,o,k,st,p:nn.Sequential(nn.Conv2d(i,o,k,st,p,bias=False),nn.BatchNorm2d(o),nn.ReLU())
        s.f=nn.Sequential(cb(1,c[0],5,2,2),cb(c[0],c[1],3,2,1),cb(c[1],c[2],3,(2,1),1),cb(c[2],c[3],3,(2,1),1),cb(c[3],c[4],(4,3),1,(0,1)))
        s.g=nn.ModuleList([nn.Sequential(nn.Conv2d(c[4],c[4],(1,5),1,(0,2*q),dilation=(1,q),bias=False),nn.BatchNorm2d(c[4]),nn.ReLU()) for q in(1,2,4,8)]); s.o=nn.Conv2d(c[4],K,1)
    def forward(s,x):
        x=s.f(x)
        for g in s.g: x=x+g(x)
        return s.o(x)[:,:,0]
def runs(m): i=np.flatnonzero(m); return [(g[0],g[-1]+1) for g in np.split(i,np.flatnonzero(np.diff(i)>1)+1)] if len(i) else []
def score(net,f,n=2500,thr=.5):
    X=np.load(f+'_x.npy',mmap_mode='r')[:n]; Y=np.load(f+'_y.npy')[:n]; P=[]
    with torch.no_grad():
        for i in range(0,len(X),32): P.append(torch.sigmoid(net(torch.tensor(np.array(X[i:i+32])).float()[:,None]/31)).numpy())
    P=np.concatenate(P); out={}
    for c,k in enumerate(KINDS):
        hit=tot=fp=0
        for p,y in zip(P[:,c],Y[:,c]):
            for a,b in runs(y==1): tot+=1; hit+=p[a:b].mean()>thr
            for a,b in runs(p>thr): fp+=(b-a>=2) and not (y[max(0,a-1):b+1]>0).any()
        out[k]=(round(hit/max(1,tot),2),round(hit/max(1,hit+fp),2),tot)
    return out
def short(o): return ' '.join(f'{k} {a:.2f}/{b:.2f}' for k,(a,b,t) in o.items())
if __name__=='__main__':
    torch.set_num_threads(4); shards=int(sys.argv[1]); out=sys.argv[2]; net=Net(); base=int(sys.argv[4]) if len(sys.argv)>4 else 100000
    if len(sys.argv)>3 and sys.argv[3]!='-': net.load_state_dict(torch.load(sys.argv[3]))
    print(sum(p.numel() for p in net.parameters()),'numbers',flush=True); B=32; per=9000//B; opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=1e-3); sch=torch.optim.lr_scheduler.OneCycleLR(opt,3e-3,total_steps=shards*(per+60),pct_start=.1); w=torch.tensor([4,6,6,4,6,4,8,8,8,10,10,10,6,8,10,12.])[None,:,None]; t0=time.time()
    gen=lambda k:subprocess.Popen(['nice','-n','5',sys.executable,'marks_data.py','train','1500',str(base+k*10000),'2'],env={**os.environ,'OMP_NUM_THREADS':'1'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); nxt=gen(0)
    for s in range(shards):
        nxt.wait(); f=f'm_train_{base+s*10000}'; X=np.load(f+'_x.npy'); Y=np.load(f+'_y.npy'); os.remove(f+'_x.npy'); os.remove(f+'_y.npy')
        if s+1<shards: nxt=gen(s+1)
        net.train(); ix=np.random.permutation(len(X)); L=[]
        for i in range(0,len(ix)-B,B):
            j=np.sort(ix[i:i+B]); x=torch.tensor(X[j]).float()[:,None]/31; x=x*(1 if np.random.rand()<.5 else -1); y=torch.tensor(Y[j]).float(); O=net(x); l=nn.functional.binary_cross_entropy_with_logits(O,(y==1).float(),pos_weight=w,reduction='none')*(y!=2); l=l.mean(); opt.zero_grad(); l.backward(); opt.step(); sch.last_epoch<sch.total_steps-1 and sch.step(); L.append(l.item())
        net.eval(); o=score(net,'m_held_970000',1200 if s+1<shards else 2500); print(s+1,'of',shards,round(np.mean(L[-60:]),4),round(time.time()-t0),'s |',short(o),flush=True); torch.save(net.state_dict(),out)
