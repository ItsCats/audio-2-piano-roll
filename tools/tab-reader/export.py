"""python export.py <in.pt> <out.onnx> [marks]: the ONNX file for the site (of the number reader, or the mark reader), checked against PyTorch."""
import os,sys,torch,numpy as np,onnxruntime as ort
src,dst=sys.argv[1:3]; marks=len(sys.argv)>3 and sys.argv[3]=='marks'
if marks: from marks_train import Net
else: from train import Net
inp,out,h=('band','marks',64) if marks else ('strip','numbers',40); m=Net(); m.load_state_dict(torch.load(src)); m.eval()
torch.onnx.export(m,(torch.randn(6,1,h,256),),dst,input_names=[inp],output_names=[out],dynamic_axes={inp:{0:'n',3:'w'},out:{0:'n',2:'c'}},opset_version=17,dynamo=False)
s=ort.InferenceSession(dst,providers=['CPUExecutionProvider'])
for w in(256,1024,872): y=torch.randn(5,1,h,w); a=m(y).detach().numpy(); b=s.run(None,{inp:y.numpy()})[0]; print(w,b.shape,float(np.abs(a-b).max()))
print(os.path.getsize(dst))
