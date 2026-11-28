"""Adapters consume only observations already delivered to predict_one."""
import importlib.util
import inspect
from pathlib import Path


def torch_load(path):
    import torch
    if str(path).endswith('.flux.json'):
        import json, base64
        import numpy as np
        value = json.loads(Path(path).read_text(encoding='utf-8'))
        if value.get('format') != 'fluxscope.gru.fp32.v1':
            raise ValueError('Unsupported FluxScope browser weight format')
        return {'model': {k: torch.from_numpy(np.frombuffer(base64.b64decode(v['data']), dtype='<f4').copy().reshape(v['shape']))
                          for k, v in value['tensors'].items()}}
    # Existing local checkpoints include NumPy/config objects. Trusted model files only.
    try:
        return torch.load(str(path), map_location='cpu', weights_only=False)
    except TypeError:
        return torch.load(str(path), map_location='cpu')


def state_dict(ck):
    import torch
    if not isinstance(ck, dict):
        raise ValueError('Expected a checkpoint dictionary; use TorchScript adapter for exported modules')
    for key in ['model', 'state_dict', 'model_state_dict']:
        if isinstance(ck.get(key), dict):
            return {k.removeprefix('module.') if hasattr(k, 'removeprefix') else (k[7:] if k.startswith('module.') else k): v for k, v in ck[key].items()}
    if ck and all(isinstance(v, torch.Tensor) for v in ck.values()):
        return ck
    raise ValueError('Checkpoint must contain model/state_dict/model_state_dict or be a raw state_dict')


class TorchPredictor:
    def __init__(self, net, device, recurrent=True, script=False):
        import torch
        self.torch = torch
        self.net = net.to(device).eval()
        self.device, self.recurrent, self.script = device, recurrent, script
        self.state = None
        self.history = []

    def predict_one(self, vector):
        torch = self.torch
        with torch.no_grad():
            x = torch.as_tensor(vector, device=self.device).reshape(1, 1, -1)
            if self.recurrent:
                y, self.state = self.net(x, self.state)
            else:
                self.history.append(x)
                value = self.net(torch.cat(self.history, dim=1))
                y = value[0] if isinstance(value, (tuple, list)) else value
            return float(y.reshape(-1)[-1].item())


def create(model, weight_path, device='cpu'):
    from app.storage import ROOT, local
    adapter = model.get('adapter', 'builtin')
    if adapter == 'python':
        module_path = local(model['plugin_path'])
        spec = importlib.util.spec_from_file_location('fluxscope_user_adapter', str(module_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        predictor = mod.create({'weight': str(weight_path), 'device': device,
                                'features': model['features'], 'options': model.get('options', {}),
                                'root': str(ROOT)})
        if not callable(getattr(predictor, 'predict_one', None)):
            raise ValueError('Python adapter must return an object with predict_one(vector)')
        return predictor
    if adapter == 'onnx':
        import onnxruntime as ort
        import numpy as np
        providers = ['CPUExecutionProvider'] if device == 'cpu' else ['CUDAExecutionProvider', 'CPUExecutionProvider']
        session = ort.InferenceSession(str(weight_path), providers=providers)
        if device == 'cuda' and 'CUDAExecutionProvider' not in session.get_providers():
            raise ValueError('CUDAExecutionProvider is unavailable; select CPU or install compatible onnxruntime-gpu')
        if len(session.get_inputs()) != 1:
            raise ValueError('Multi-input/state ONNX graphs need a Python adapter')
        class OnnxPredictor:
            def __init__(self):
                self.history = []
            def predict_one(self, vector):
                self.history.append(vector.copy())
                x = np.asarray(self.history, dtype=np.float32)[None]
                outputs = session.run(None, {session.get_inputs()[0].name: x})
                return float(np.asarray(outputs[0]).reshape(-1)[-1])
        return OnnxPredictor()
    import torch
    if adapter == 'torchscript':
        # File objects avoid legacy Windows TorchScript Unicode-path failures.
        with Path(weight_path).open('rb') as stream:
            net = torch.jit.load(stream, map_location=device)
        return TorchPredictor(net, device, recurrent=False, script=True)
    if adapter != 'builtin':
        raise ValueError('Unknown adapter: ' + adapter)
    ck = torch_load(weight_path)
    weights = state_dict(ck)
    arch = model.get('architecture', 'GRU')
    if arch in ['GRU', 'LSTM']:
        from models.network import Network
        input_dim = weights['proj.0.weight'].shape[1]
        if input_dim != len(model['features']):
            raise ValueError('Model features and checkpoint input dimension differ')
        gate_count = 3 if arch == 'GRU' else 4
        hidden = weights['rnn.weight_hh_l0'].shape[0] // gate_count
        net = Network(input_dim, hidden, weights['norm.0.weight'].shape[0], arch)
    else:
        from models.encoder_models import Network
        net = Network(arch)
    net.load_state_dict(weights, strict=True)
    if arch == 'Transformer':
        net.encoder[1].position_scale = ck.get('config', {}).get('model_runtime', {}).get('position_scale', 1.)
    return TorchPredictor(net, device, recurrent=arch in ['GRU', 'LSTM', 'BiLSTM'])
