"""Practice tabs with marks, in batches: python marks_data.py train|held <tabs> <first seed> [processes]"""
import sys,os,numpy as np; from multiprocessing import Pool; import marks as Q,draw as D; from data import norm
def one(a):
    seed,held=a; r=np.random.default_rng(seed)
    while True:
        try: R,Y=Q.draw(r,D.HELD if held else D.TRAIN); break
        except Exception as e: pass
    # bands with nothing on them are common: keep some
    keep=(Y==1).any((1,2))|(r.random(len(R))<.35); keep=keep if held or keep.any() else np.ones(len(R),bool); keep=np.ones(len(R),bool) if held else keep
    return np.round(norm(R[keep])*31).astype(np.int8),Y[keep]
if __name__=='__main__':
    k,n,base=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
    with Pool(int(sys.argv[4]) if len(sys.argv)>4 else 4) as p: L=p.map(one,[(base+i,k=='held') for i in range(n)],chunksize=10)
    X=np.concatenate([l[0] for l in L]); Y=np.concatenate([l[1] for l in L]); np.save(f'm_{k}_{base}_x.npy',X); np.save(f'm_{k}_{base}_y.npy',Y); print(k,X.shape,{q:int((Y[:,i]==1).any(1).sum()) for i,q in enumerate(Q.KINDS)})
