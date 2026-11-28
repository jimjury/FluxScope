"""Export a compatible single-layer GRU checkpoint for the static browser edition."""
import argparse
import base64
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))

def main():
    from app.adapters import torch_load,state_dict
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('checkpoint')
    parser.add_argument('output')
    parser.add_argument('--features',default='Voltage_V,Current_A,T')
    parser.add_argument('--scaler')
    parser.add_argument('--factor',type=float,default=100)
    parser.add_argument('--unit',default='%')
    parser.add_argument('--warmup',type=int,default=31)
    args=parser.parse_args()
    weights=state_dict(torch_load(Path(args.checkpoint)))
    required=['proj.0.weight','proj.0.bias','rnn.weight_ih_l0','rnn.weight_hh_l0','rnn.bias_ih_l0','rnn.bias_hh_l0',
              'norm.0.weight','norm.0.bias','head.0.weight','head.0.bias','head.3.weight','head.3.bias']
    if set(weights)!=set(required):raise ValueError('Only the compatible GRU backbone is supported')
    features=[x.strip() for x in args.features.split(',')]
    if len(features)!=weights['proj.0.weight'].shape[1]:raise ValueError('Feature count differs from checkpoint')
    tensors={}
    for k,v in weights.items():
        a=v.detach().cpu().numpy().astype('<f4')
        tensors[k]=dict(shape=list(a.shape),data=base64.b64encode(a.tobytes()).decode())
    result=dict(format='fluxscope.gru.fp32.v1',architecture='GRU',features=features,tensors=tensors,
                output_factor=args.factor,output_unit=args.unit,warmup=args.warmup,
                scaler=json.loads(Path(args.scaler).read_text(encoding='utf-8-sig')) if args.scaler else None)
    Path(args.output).write_text(json.dumps(result,separators=(',',':')),encoding='utf-8')
    print(args.output)

if __name__=='__main__':main()
