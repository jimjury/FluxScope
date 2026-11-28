# FluxScope

本地与浏览器推理观测台：逐点预测、动态曲线、真实值对照、RMSE/MAE、暂停与回放速度、运行记录和结果导出。

**[在线运行](https://jimjury.github.io/FluxScope/)** · **[下载本地版](https://github.com/jimjury/FluxScope/releases/latest)**

## 在线版

直接打开网页，无需安装Python。GRU在浏览器Web Worker中逐点计算，输入不发送到推理服务器。支持CSV/TSV、JSON/JSONL及兼容的FluxScope GRU权重，提供曲线游标、暂停/继续、速度、误差、导出和浏览器本地历史。

GitHub Pages不运行Python、Conda、CUDA或任意Python适配器。在线版不会伪装成本机环境，也不报告不可靠的进程RSS。

## 本地版

下载Release解压，在文件夹执行：

    python -m pip install -r requirements.txt
    python main.py serve

Windows也可双击START.cmd。浏览器打开终端显示的本机地址，界面选择自己的Python/Conda环境。

本地版支持兼容PyTorch结构、TorchScript、ONNX及Python适配器，更多数据格式、CPU/CUDA与进程统计。可导入自己的数据和权重，不需要原SOC工程目录。

## 精简发布范围

当前公开仓库只含应用源码与空资源登记，不预装实验权重、scaler或测试数据。运行日志、历史归档、个人环境设置和133MB本机完整资源包均不上传。

打开网页后，在“资源与扩展”导入自己的CSV/JSON及.flux.json模型。网页使用浏览器本地计算，文件不发送到GitHub服务器。Conda、PyTorch及其他模型格式请使用本地版。

导出工具按FP32字节保存兼容checkpoint，不重新训练。JavaScript与PyTorch运算顺序有正常浮点微差；浏览器耗时不是Python/CUDA耗时。实验资产如需公开，将另行确认发布范围。

## 数据与自己的模型

每行一个时间点，默认列为Step_Runtime_sec、Voltage_V、Current_A、T及可选SOC。SOC标签0–1时显示倍率100，0–100时倍率1。列名可映射；不在测试序列上重新拟合scaler。

兼容单层GRU checkpoint可用已有PyTorch环境导出：

    python tools/export_browser_model.py my_model.pt my_model.flux.json --scaler scaler.json

在线资源页选择GRU并上传.flux.json。其他结构、多输入或Python代码用本地版，见[模型接入](docs/MODEL_ADAPTERS.md)。

## 目录

app/models/web为本地应用；browser/site为在线版；config为空资源登记；tools为导出工具；docs/AGENT为说明；.github/workflows为部署与Release打包。library由用户自行导入后产生。

本地记录写runs，在线记录写访问者IndexedDB。删除保留回收记录。SOC仪表限0–100%，曲线与误差保留原始预测。

## 来源与边界

软件源于已有Panasonic18650PF、LG HG2实验；本公开版不含这些实验数据。相关原始公开数据：[Panasonic](https://data.mendeley.com/datasets/wykht8y7tg/1)、[LG](https://data.mendeley.com/datasets/b5mj79w5w9/2)。演示回放不等于未知工况独立验证；数据使用遵循来源条款。

[GitHub Pages限制](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)。
