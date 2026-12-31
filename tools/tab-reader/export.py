"""python export.py <in.pt> <out.onnx>: the ONNX file for the site, checked against PyTorch."""
import sys,torch,numpy as np,onnx,onnxruntime as ort; from train import Net
src,dst=sys.argv[1:3]; m=Net(); m.load_state_dict(torch.load(src)); m.eval(); x=torch.randn(6,1,40,256)
torch.onnx.export(m,(x,),dst,input_names=['strip'],output_names=['numbers'],dynamic_axes={'strip':{0:'n',3:'w'},'numbers':{0:'n',2:'c'}},opset_version=17,dynamo=False)
s=ort.InferenceSession(dst,providers=['CPUExecutionProvider']); 
for w in(256,1024,872): 
    y=torch.randn(5,1,40,w); a=m(y).detach().numpy(); b=s.run(None,{'strip':y.numpy()})[0]; print(w,b.shape,float(np.abs(a-b).max()))
import os; print(os.path.getsize(dst))
