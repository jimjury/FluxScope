"""Export self-contained, browser-readable FP32 GRU weights without retraining."""
import base64
import json
from pathlib import Path
from app.storage import ROOT, VERSION, catalog, read_json, sha, write_json


def export_weight(weight, model, output):
    import numpy as np
    from app.adapters import torch_load, state_dict
    state = state_dict(torch_load(ROOT / weight['path']))
    tensors = {}
    for name, tensor in state.items():
        array = tensor.detach().cpu().numpy().astype('<f4')
        tensors[name] = {'shape': list(array.shape), 'data': base64.b64encode(array.tobytes()).decode('ascii')}
    value = {'format': 'fluxscope.gru.fp32.v1', 'architecture': 'GRU',
             'features': model['features'], 'output_factor': model.get('output_factor', 100),
             'output_unit': model.get('output_unit', '%'), 'tensors': tensors,
             'source_sha256': weight['sha256'],
             'scaler': read_json(ROOT / weight['scaler']), 'warmup': weight.get('warmup', 0)}
    write_json(output, value)
    return value


def build():
    import shutil
    stage = ROOT / 'publish/FluxScope'
    stage.mkdir(parents=True, exist_ok=True)
    # Explicit allowlist: no run histories, credentials, local settings or absolute provenance.
    for folder in ['app', 'models', 'web', 'docs', 'AGENT', 'browser', 'tools']:
        for p in (ROOT / folder).rglob('*'):
            if p.is_file() and '__pycache__' not in p.parts:
                dest = stage / p.relative_to(ROOT)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(str(p), str(dest))
    for name in ['main.py', 'START.cmd', 'requirements.txt', 'AGENTS.md']:
        shutil.copy2(str(ROOT / name), str(stage / name))
    c = catalog()
    wanted = [('Panasonic · final8', '25', 'UDDS'), ('Panasonic · final8', '-10', 'UDDS'),
              ('Panasonic · GRU128', '-20', 'LA92'), ('LG · final8', '-20', 'UDDS'),
              ('LG · GRU128', '-20', 'UDDS')]
    models, weights, datasets, data_ids = [], [], [], set()
    for collection, temp, condition in wanted:
        original = next(w for w in c['weights'] if w['collection'] == collection and w['temperature'] == temp and w['condition'] == condition)
        model = next(m for m in c['models'] if m['id'] == original['model_id'])
        if not models:
            models.append(model)
        relative = 'library/weights/' + original['id'] + '.flux.json'
        export_weight(original, model, stage / relative)
        weight = {k: v for k, v in original.items() if k not in ['source', 'config', 'reference_RMSE', 'reference_MAE']}
        weight['path'] = relative
        weight['sha256'] = sha(stage / relative)
        weight['source_sha256'] = original['sha256']
        weights.append(weight)
        data = next(d for d in c['datasets'] if d['dataset'] == original['dataset'] and d['temperature'] == temp and d['condition'] == condition and d['kind'] == 'raw')
        if data['id'] not in data_ids:
            for rel in [data['path'], data['scaler']]:
                dest = stage / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                if rel==data['path']:
                    import csv
                    with (ROOT/rel).open(encoding='utf-8-sig',newline='') as src, dest.open('w',encoding='utf-8',newline='') as dst:
                        reader=csv.reader(src);writer=csv.writer(dst);writer.writerow(next(reader))
                        for i,row in enumerate(reader):
                            if i>=2000:break
                            writer.writerow(row)
                else:
                    shutil.copy2(str(ROOT / rel), str(dest))
            data=dict(data,rows=min(2000,data['rows']),name=data['name']+' · 2000点节选',excerpt=True)
            datasets.append(data)
            data_ids.add(data['id'])
    compact = {'version': VERSION, 'edition': 'browser-and-local-lite',
               'models': models, 'weights': weights, 'datasets': datasets}
    write_json(stage / 'config/catalog.json', compact)
    site = stage / 'site'
    site.mkdir(exist_ok=True)
    for p in (ROOT / 'browser').glob('*.js'):
        shutil.copy2(str(p), str(site / p.name))
    html = (ROOT / 'web/index.html').read_text(encoding='utf-8')
    html = html.replace('href="/favicon.svg"', 'href="./favicon.svg"').replace('href="/style.css"', 'href="./style.css"')
    html = html.replace('<script src="/app.js"></script>', '<script src="./bridge.js"></script><script src="./app.js"></script>')
    (site / 'index.html').write_text(html, encoding='utf-8')
    for name in ['style.css', 'app.js', 'favicon.svg']:
        shutil.copy2(str(ROOT / 'web' / name), str(site / name))
    # Pages uses a nested project URL, so all browser assets are relative.
    shutil.copytree(str(stage / 'library'), str(site / 'library'), dirs_exist_ok=True)
    write_json(site / 'catalog.json', compact)
    (site / '.nojekyll').write_text('', encoding='utf-8')
    result = {'stage': str(stage), 'weights': len(weights), 'datasets': len(datasets),
              'files': sum(p.is_file() for p in stage.rglob('*')),
              'bytes': sum(p.stat().st_size for p in stage.rglob('*') if p.is_file())}
    write_json(ROOT / 'reports/PUBLICATION_BUILD.json', result)
    print(json.dumps(result))
    return stage
