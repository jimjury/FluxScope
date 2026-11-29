# FluxScope

本地与浏览器推理观测台：逐点预测、动态曲线、真实值对照、RMSE/MAE、暂停与回放速度、运行记录和结果导出。

**[在线运行](https://jimjury.github.io/FluxScope/)** · **[下载本地版](https://github.com/jimjury/FluxScope/archive/refs/heads/main.zip)**

## 在线版

直接打开网页，无需安装Python。GRU在浏览器Web Worker中逐点计算，输入不发送到推理服务器。支持 CSV/TSV、JSON/JSONL、平面 Parquet 及兼容的FluxScope GRU权重，提供曲线游标、暂停/继续、速度、误差、导出和浏览器本地历史。

第一次打开可以点击「试用示例数据」，查看模拟原始数据或运行配套模型对照模拟真值，无需选文件。

GitHub Pages不运行Python、Conda、CUDA或任意Python适配器。在线版不会伪装成本机环境，也不报告不可靠的进程RSS。

## 本地版

下载最新版源码包并解压，在文件夹执行：

    python -m pip install -r requirements.txt
    python main.py serve

Windows也可双击START.cmd。浏览器打开终端显示的本机地址，界面选择自己的Python/Conda环境。

本地版支持兼容PyTorch结构、TorchScript、ONNX及Python适配器，更多数据格式、CPU/CUDA与进程统计。可导入自己的数据和权重，不需要原SOC工程目录。

## 精简发布范围

当前公开仓库只含应用源码与空资源登记，不预装实验权重、scaler或测试数据。运行日志、历史归档、个人环境设置和133MB本机完整资源包均不上传。

在侧栏点「选择本地数据文件…」或「选择本地模型 / 权重…」，从任意可访问的文件夹一次选多个文件，也可分几次加入待登记列表；在「资源与扩展」统一检查并登记。成功项入库，失败项保留供重试。下拉菜单只列已登记资源；不需要输入 Windows 路径。在线版将导入的资源和正式运行档案保存于当前浏览器配置中；刷新或关闭再打开后可以继续使用。清理浏览器站点数据、切换浏览器配置或退出隐私模式可能清掉或无法读取这些记录。重要结果应另行导出。Conda、PyTorch 及其他模型格式请使用本地版。

「数据视图」统一切换原始曲线和预测。两个导入入口各有队列；「处理数值」使用已按模型要求处理的值，不再应用 scaler。同一页面会话内，同名且内容与导入设置都一致的文件会提示并跳过，同名异内容可分别登记。「原始数值」页可直接查看所选文件里每个数值列的曲线，不需模型或运行。预览最多取文件前 2,000 条，宽表可能更少，页面会标明实际范围；缺值留断点。推理控制仅在「推理观测台」。

导出工具按FP32字节保存兼容checkpoint，不重新训练。JavaScript与PyTorch运算顺序有正常浮点微差；浏览器耗时不是Python/CUDA耗时。实验资产如需公开，将另行确认发布范围。

## 数据与自己的模型

每行一个观测点。输入数量及顺序来自模型声明，数据列可自动匹配或手动映射。每项模型输出独立显示预测、可选真值、单位和误差；例如模型同时输出 SOC / SOH 时会有两张预测图。数据文件出现某列不代表模型能预测该列。详见[通用模型和数据契约](docs/MODEL_CONTRACT.md)。

### 数据缺失怎么处理

- 导入时预览提示空白或非数值；只有映射的输入列、所选时间列和所选真值列影响运行。原文件不改动，也不会自动填零、插值或删掉有字段的记录。
- 开始推理前检查完整文件中的所选列，包括不评分的预热段。发现空白、非数值或非有限值时阻止运行，提示第几条数据及列名。真实的数值 0 可正常使用。
- 输入列有问题需修正原数据。时间必须非递减；仅对确知等间隔的完整序列，可以不选择时间列，改用正确的采样间隔。
- 只有某个目标的真值列有问题、且只想看预测时，选择「不提供真实值」。这会保留输入序列、该目标不计算 RMSE/MAE，导出的 `is_scored` 为 false。不要为补齐评分而填 0 或删行。
- 「第几条数据」从表头后的第一条记录计数，不是源文件的物理行号。完全空的分隔行不作为采样记录；含分隔符的空记录仍参与校验。

兼容单层GRU checkpoint可用已有PyTorch环境导出：

    python tools/export_browser_model.py my_model.pt my_model.flux.json --scaler scaler.json

在线资源页从兼容的 .flux.json 读取模型声明（支持多输入和声明的多输出）。本地版可批量登记同结构权重，并用 TorchScript、ONNX 或 Python 适配器接入其他结构；数据文件只决定列映射，不能决定模型结构。见[模型接入](docs/MODEL_ADAPTERS.md)。

## 目录

app/models/web为本地应用；browser/site为在线版；config为空资源登记；tools为导出工具；docs/AGENT为说明；.github/workflows为部署与Release打包。library由用户自行导入后产生。

本地记录写 runs；在线资源及运行档案保存在浏览器 IndexedDB，导入的文件不上传至 GitHub。资源页可清除浏览器副本，不影响已有运行档案。显示及导出均不裁剪预测值。

## 来源与边界

软件源于已有Panasonic18650PF、LG HG2实验；本公开版不含这些实验数据。相关原始公开数据：[Panasonic](https://data.mendeley.com/datasets/wykht8y7tg/1)、[LG](https://data.mendeley.com/datasets/b5mj79w5w9/2)。演示回放不等于未知工况独立验证；数据使用遵循来源条款。

[GitHub Pages限制](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)。

### 开发静态浏览器版

运行 `npm ci --prefix browser/parquet --ignore-scripts`、`npm run --prefix browser/parquet build`，再用本机 HTTP 服务打开 `site/`。Parquet 解析器与许可证由部署一并生成，解析在本机浏览器 Worker 中进行，不向第三方传文件。在线版面向平面表，单文件 128 MiB、最多 50 万行或 500 万单元格，并设解压上限；复杂类型或超限文件请预处理或用本地版。
