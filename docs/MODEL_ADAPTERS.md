# 模型与权重

## 内置

GRU/LSTM采用proj32、单层单向循环、Tanh瓶颈、64维head，输入/hidden/瓶颈维数从权重读取，其他结构需与定义一致。不是任意自定义GRU都兼容。

支持含model/state_dict/model_state_dict的checkpoint或裸state_dict，严格校验键和维数。六编码器定义见models/encoder_models.py，恢复Transformer位置倍率。BiLSTM为原项目PrefixEndpointBiLSTM，不是离线全序列双向预测。

递归网络保留状态；CNN/TCN/Transformer对截至当前的完整前缀重算端点，长序列更慢。

## 导出模型

TorchScript/ONNX默认float32单输入[1, prefix_length, features]，取最后输出标量；需支持对应动态长度。TorchScript返回Tensor或首项为预测Tensor的元组。ONNX仅单输入图。多输入/显式状态/不同输出协议需Python适配器。

## Python

上传单个.py文件及权重，提供create(context)，返回有predict_one(vector)的对象。

context包含weight（绝对路径）、device、features（声明顺序）、root及options。vector是按列映射和固定scaler转换后的float32一维特征。只使用当前点和此前状态，返回一个浮点预测；可选close清理资源。

完整模板models/plugin_example.py。其他库如joblib/sklearn可在适配器中加载，所选环境需安装依赖。单独一个.pkl/.joblib不能自动知道结构与输入输出协议。

worker负责显示倍率、评分、计时和存储；适配器不要重复乘显示倍率，不要读取未来输入。建议单文件自含，额外依赖需在分享环境安装。

PyTorch完整checkpoint、pickle/joblib和Python可执行代码，只运行可信来源；首次执行用户模型在界面确认。数据不上传云端，服务仅监听127.0.0.1。
