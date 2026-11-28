"""State-dict compatible backbone of the supplied SOC experiments."""
import torch
from torch import nn


class Network(nn.Module):
    def __init__(self, input_dim=3, hidden=128, bottleneck=8, cell='GRU'):
        super().__init__()
        self.proj = nn.Sequential(nn.Linear(input_dim, 32), nn.SiLU())
        self.rnn = (nn.GRU if cell == 'GRU' else nn.LSTM)(32, hidden, num_layers=1, batch_first=True)
        self.norm = nn.Sequential(nn.Linear(hidden, bottleneck), nn.Tanh())
        self.head = nn.Sequential(nn.Linear(bottleneck, 64), nn.SiLU(), nn.Dropout(.1), nn.Linear(64, 1))

    def forward(self, x, state=None):
        z, state = self.rnn(self.proj(x), state)
        return self.head(self.norm(z)).squeeze(-1), state
