# 本地工单跟踪

- 每个功能使用 `.scratch/<feature-slug>/`。发布新规格时写入该目录的 `spec.md`。处理已有需求时，读取用户指定的文档，例如 `docs/requirements.md`。
- 工单存放在 `.scratch/<feature-slug>/issues/`，一票一文件，按依赖顺序从 `01` 编号。用 `Blocked by` 记录前置工单，用 `Status` 记录当前状态。
- 追加讨论时，将内容写在工单底部的 `## Comments` 下。
- 使用 `wayfinder` 时，将地图写入 `.scratch/<effort>/map.md`。子工单使用同目录的 `issues/`，以 `Type` 记录任务类型。按编号领取最早一张依赖已解决的可用工单，领取时标记 `claimed`，完成后在 `## Answer` 下记录结果、标记 `resolved`，并从地图链接到结果。
