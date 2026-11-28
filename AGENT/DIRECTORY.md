# 目录职责

根README有完整目录表。约定：

- app/models/web保存正式代码；config/catalog.json唯一活动登记。
- library/weights按SHA去重，各工况配置仍独立。
- runs保存每次源码快照、有效请求、runtime、INPUT_SHA256、predictions、events、summary/report或failure。
- Archive保存替换前版本，ad_hoc/YYYYMMDD_任务保存一次性脚本。
- reports保存验收，不作预测唯一来源；manifest保存来源。
- packages只含当前资源与运行所需文件，不含已有包和历史运行。
- 文件上传创建library/imported/时间，不覆盖原文件；新增版本替换使用选择，旧资源保留。
