"""Strict, explicit data import. No imputation, label guessing or scaler fitting."""
import csv
import json
from pathlib import Path


def load_table(path, options=None):
    import pandas as pd
    import numpy as np
    options = options or {}
    path = Path(path)
    suffix = path.suffix.lower()
    if suffix in ['.csv', '.tsv', '.txt']:
        delimiter = options.get('delimiter') or ('\t' if suffix == '.tsv' else None)
        encoding = options.get('encoding') or 'utf-8-sig'
        try:
            frame = pd.read_csv(path, sep=delimiter, engine='python', encoding=encoding)
        except UnicodeDecodeError:
            if options.get('encoding'):
                raise
            frame = pd.read_csv(path, sep=delimiter, engine='python', encoding='gb18030')
    elif suffix in ['.xlsx', '.xls', '.xlsm']:
        sheet = options.get('sheet') or 0
        frame = pd.read_excel(path, sheet_name=sheet)
    elif suffix in ['.jsonl', '.ndjson']:
        frame = pd.read_json(path, lines=True)
    elif suffix == '.json':
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        if isinstance(value, dict) and isinstance(value.get('data'), list):
            value = value['data']
        frame = pd.DataFrame(value)
    elif suffix == '.parquet':
        frame = pd.read_parquet(path)
    elif suffix == '.feather':
        frame = pd.read_feather(path)
    elif suffix in ['.npz', '.npy', '.mat']:
        names = [x.strip() for x in options.get('array_columns', '').split(',') if x.strip()]
        if suffix == '.mat':
            from scipy.io import loadmat
            arrays = {k: v for k, v in loadmat(path).items() if not k.startswith('__')}
        elif suffix == '.npz':
            with np.load(path, allow_pickle=False) as z:
                arrays = {k: z[k] for k in z.files}
        else:
            arrays = {'data': np.load(path, allow_pickle=False)}
        if arrays and all(v.ndim == 1 for v in arrays.values()) and len({len(v) for v in arrays.values()}) == 1:
            frame = pd.DataFrame(arrays)
        else:
            key = options.get('array_key') or ('data' if 'data' in arrays else next(iter(arrays)))
            array = arrays[key]
            if array.dtype.names:
                frame = pd.DataFrame.from_records(array)
            else:
                if array.ndim != 2:
                    raise ValueError('Array must be a two-dimensional matrix or named one-dimensional columns')
                frame = pd.DataFrame(array, columns=names or ['column_' + str(i) for i in range(array.shape[1])])
    else:
        raise ValueError('Unsupported data format: ' + suffix)
    frame.columns = [str(c).strip() for c in frame.columns]
    if len(set(frame.columns)) != len(frame.columns):
        raise ValueError('Duplicate column names are not allowed')
    if not len(frame) or not len(frame.columns):
        raise ValueError('Data table is empty')
    return frame


def preview(path, options=None):
    import pandas as pd
    f = load_table(path, options)
    numeric = {}
    for c in f.columns:
        s = pd.to_numeric(f[c], errors='coerce')
        finite = s.replace([float('inf'), float('-inf')], float('nan')).dropna()
        numeric[c] = {'numeric_rows': int(len(finite)), 'missing_rows': int(s.isna().sum()),
                      'min': float(finite.min()) if len(finite) else None,
                      'max': float(finite.max()) if len(finite) else None}
    return {'rows': len(f), 'columns': list(f.columns), 'sample': json.loads(f.head(6).to_json(orient='records', date_format='iso')),
            'numeric': numeric}


def prepare(request, model):
    import pandas as pd
    import numpy as np
    from app.storage import local, read_json
    f = load_table(local(request['data_path']), request.get('format'))
    feature_names = model['features']
    mapping = request.get('mapping', {})
    columns = [mapping.get(k, k) for k in feature_names]
    absent = [x for x in columns if x not in f.columns]
    if absent:
        raise ValueError('Missing feature columns: ' + ', '.join(absent))
    if len(columns) != len(set(columns)):
        raise ValueError('Each model feature needs its own input column')
    x = f[columns].apply(pd.to_numeric, errors='raise').to_numpy(dtype=np.float64)
    if not np.isfinite(x).all():
        raise ValueError('Feature values contain missing/NaN/Infinity. Import never silently fills or drops rows.')
    physical = x.copy()
    scaler_path = request.get('scaler_path')
    if request.get('input_kind', 'raw') == 'raw' and scaler_path:
        scaler = read_json(local(scaler_path))
        for j, feature in enumerate(feature_names):
            offset = float(scaler['offset'][feature])
            scale = float(scaler['scale'][feature])
            if not np.isfinite(offset) or not np.isfinite(scale) or scale == 0:
                raise ValueError('Invalid scaler for ' + feature)
            x[:, j] = (x[:, j] - offset) / scale
    target = request.get('target_column')
    y = None
    if target:
        if target not in f.columns:
            raise ValueError('Target column does not exist: ' + target)
        y = pd.to_numeric(f[target], errors='raise').to_numpy(dtype=np.float64) * float(request.get('target_factor', 100))
        if not np.isfinite(y).all():
            raise ValueError('Target values contain missing/NaN/Infinity')
    time_col = request.get('time_column')
    if time_col:
        if time_col not in f.columns:
            raise ValueError('Time column does not exist: ' + time_col)
        try:
            times = pd.to_numeric(f[time_col], errors='raise').to_numpy(dtype=np.float64)
        except (ValueError, TypeError):
            parsed = pd.to_datetime(f[time_col], errors='raise', utc=True)
            times = (parsed - parsed.iloc[0]).dt.total_seconds().to_numpy()
        if not np.isfinite(times).all() or np.any(np.diff(times) < 0):
            raise ValueError('Time must be finite and non-decreasing')
    else:
        interval = float(request.get('sample_interval', 1))
        if not np.isfinite(interval) or interval <= 0:
            raise ValueError('Sample interval must be positive')
        times = np.arange(len(f), dtype=np.float64) * interval
    # Always replay from row zero so historical state is not silently discarded.
    limit = int(request.get('max_points') or len(f))
    if limit <= 0:
        raise ValueError('max_points must be positive or blank for full data')
    n = min(limit, len(f))
    x = x[:n].astype(np.float32)
    if not np.isfinite(x).all():
        raise ValueError('Normalized features overflow float32')
    return x, physical[:n], None if y is None else y[:n], times[:n], len(f)
