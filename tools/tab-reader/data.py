import sys,numpy as np; from multiprocessing import Pool; import draw as D
from scipy.ndimage import uniform_filter
C=160      # one answer every 4 px
def norm(R):
    """[n,40,W] uint8 -> float: what stands out from its surroundings, at an even strength"""
    a=R.astype(np.float32); h=a-uniform_filter(a,(1,25,25),mode='nearest'); return np.clip(h/(np.sqrt(np.maximum(uniform_filter(h*h,(1,41,81),mode="nearest"),0))+4),-4,4)
def one(a):
    seed,held=a; r=np.random.default_rng(seed); 
    while True:
        try: R,L=D.draw(r,D.HELD if held else D.TRAIN); break
        except Exception as e: err=e
    y=np.full((len(R),C),255,np.uint8); g=np.zeros((len(R),C),np.uint8)
    for k,l in enumerate(L):
        for x,c,gh in l:
            j=int(x//4); y[k,j]=c; g[k,j]=gh
    X=norm(R); return (np.round(X*31).astype(np.int8)),y,g
def make(n,base,held,out):
    with Pool(4) as p: Q=p.map(one,[(base+i,held) for i in range(n)],chunksize=20)
    np.savez(out,x=np.concatenate([q[0] for q in Q]),y=np.concatenate([q[1] for q in Q]),g=np.concatenate([q[2] for q in Q]))
if __name__=='__main__':
    import os; os.environ['OMP_NUM_THREADS']='1'
    k=sys.argv[1]; make(int(sys.argv[2]),int(sys.argv[3]),k=='held',f'd_{k}_{sys.argv[3]}.npz'); print('done',k)
