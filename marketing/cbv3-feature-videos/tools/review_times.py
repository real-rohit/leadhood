import json,re,sys
v=sys.argv[1]
idx=open(f'projects/{v}/index.html').read()
st={m.group(1):(float(m.group(2)),float(m.group(3))) for m in re.finditer(r'<div id="(s\d+)"[^>]*data-start="([\d.]+)" data-duration="([\d.]+)"',idx)}
sp=json.load(open(f'specs/{v}.json'))['scenes']
ts=[]
for k,(a,d) in st.items():
    sc=sp[k]
    if sc['type']!='screen': ts.append(a+d*0.7); continue
    n=len(sc['shots'])
    for i,sh in enumerate(sc['shots']):
        seg=d/n; nf=len(sh['focus'])
        for j in range(nf): ts.append(a+i*seg+seg*(j+1)/(nf+1)+0.7)
print(','.join(f'{t:.1f}' for t in ts))
