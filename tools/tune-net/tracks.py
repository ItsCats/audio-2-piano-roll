import sys,json,os,mido
P=sys.argv[1]; out={}
for d in sorted(os.listdir(P)):
    if len(d)!=3 or not d.isdigit(): continue
    m=mido.MidiFile(f'{P}/{d}/{d}.mid'); tempo=[]; t=0
    for msg in m.tracks[0]:
        t+=msg.time
        if msg.type=='set_tempo': tempo.append((t,msg.tempo))
    tempo=tempo or [(0,500000)]; pts=[];s=0;last=0;tp=500000
    for a,b in tempo: s+=(a-last)*tp/1e6/m.ticks_per_beat; last=a; tp=b; pts.append((a,s,b))
    def sec(tk):
        q=(0,0,500000)
        for p in pts:
            if p[0]<=tk: q=p
            else: break
        return q[1]+(tk-q[0])*q[2]/1e6/m.ticks_per_beat
    r={}
    for tr in m.tracks:
        nm=tr.name.strip().upper()
        if nm not in('MELODY','BRIDGE','PIANO'): continue
        t=0;on={};ns=[]
        for msg in tr:
            t+=msg.time
            if msg.type=='note_on' and msg.velocity>0: on[msg.note]=(t,msg.velocity)
            elif msg.type in('note_off','note_on') and msg.note in on: a,v=on.pop(msg.note); ns.append([round(sec(a),4),msg.note,round(max(.03,sec(t)-sec(a)),4),round(v/127,3)])
        r[nm]=sorted(ns)
    out[d]=r
json.dump(out,open(sys.argv[2],'w')); print(len(out))
