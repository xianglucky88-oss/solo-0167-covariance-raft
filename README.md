# Covariance Raft · 流式协方差草图

在固定草图行预算内吸收嵌入向量，合并不相交分片并给出方向能量近似与损失界；对来源版本有交叠的归档做按方向相容性复核，并在清理前交接可离线复现的最小检查点集。

`Sketch(width, budget, shardId)` 接收有限的定长数值向量，要求 `2 ≤ budget ≤ min(width,64)`。草图处理未中心化的二阶矩。满预算时经行 Gram 阵的 Jacobi 对角化缩小平方奇异值，保留压缩行及累计损失。

## 运行

需要 Node.js 20 或更新版本。在仓库根目录执行以下命令。

```sh
npm run build
npm run example
node examples/workflows.js ingestion
```

`src/index.js` 为公共 ES module 入口，`examples/workflows.js` 包含完整调用示例，`.project-runtime.json` 列出可独立运行的工作流。输入约束及模块职责见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 交叠归档与交接

归档查询的输入是一份登记（来源版本清单与登记方向）和一组归档回执；每份回执带一个版本化检查点，并声明它覆盖哪些来源版本。查询沿用现有草图的方向能量界，把每份回执的区间解释为所覆盖来源版本的合计能量，并在每个登记方向上分别判断各份归档能否由同一组来源能量同时解释：

- `queryArchive(registration, receipts)`：给出整批在各方向上的最紧范围，逐方向区分 `complete`、`under-covered`（来源覆盖不足）与 `conflict`（证据冲突）。每个指定来源版本只计一次；异注册、越界覆盖、撤回的回执被排除并报告。
- `queryArchiveAtStation(registration, receipts)`：分站用自有副本复核，复用同一分析，结论与集中查询一致。
- `handoffPlan(registration, receipts)`：清理前返回最少需要保留的检查点份数及一组自带载荷的检查点，可在其他站点全部离线后按同一口径独立复现这些范围。
- `replayHandoff(plan)` / `verifyHandoff(plan, updates)`：离线重放原方案，并在收到补登或撤回回执后判断原交接方案是否仍能复现当前结论。
