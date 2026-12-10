# Covariance Raft · 流式协方差草图

在固定草图行预算内吸收嵌入向量，合并不相交分片并给出方向能量近似与损失界。

## 输入、计算和边界

- `Sketch(width, budget, shardId)` 接收有限的定长数值向量，要求 `2 ≤ budget ≤ min(width,64)`。草图处理未中心化的二阶矩。满预算时经行 Gram 阵的 Jacobi 对角化缩小平方奇异值，保留压缩行及累计损失。
- `directionEnergy` 报告 `||Bv||²` 及加上累计损失乘 `||v||²` 的估计上端。实数界由压缩构造得到，运行值受浮点舍入影响。`axes` 提取近似主轴，`project` 返回坐标、重建和残差。
- `merge` 只接收同维同预算、来源身份不相交的快照，合并积分量并继续按预算压缩。`encode` 和 `decode` 使用版本化 JSON。合并顺序可能影响近似结果。

## 可运行工作流

### 预算内吸收

`Sketch.pushBatch` 的示例命令是 `node examples/workflows.js ingestion`。收录完整批并维护有界草图。无效行使整批失败。

### 无交叠分片合并

`merge` 的示例命令是 `node examples/workflows.js merge`。合并各分片方向信息。重复分片拒绝。

### 查询方向能量

`directionEnergy` 的示例命令是 `node examples/workflows.js direction`。给出指定方向能量近似区间。查询溢出时拒绝。

### 主轴提取

`axes` 的示例命令是 `node examples/workflows.js axes`。按草图谱返回主方向。秩超出预算拒绝。

### 投影重建

`project` 的示例命令是 `node examples/workflows.js projection`。输出坐标、重建和残差。目标秩无效时报错。

### 能量保留率

`retainedEnergy` 的示例命令是 `node examples/workflows.js energy`。报告原始能量保留情况。空草图比值按约定处理。

### 逐坐标区间

`componentIntervals` 的示例命令是 `node examples/workflows.js coordinates`。输出全部单坐标能量范围。维数不兼容不合并。

### 检查点编解码

`encode/decode` 的示例命令是 `node examples/workflows.js roundtrip`。恢复版本、能量及方向界。未知版本拒绝。

### 多分片计算

`fromShards` 的示例命令是 `node examples/workflows.js shards`。局部草图合并后可查询全局方向。无分片拒绝。

### 预算对照

`compareBudgets` 的示例命令是 `node examples/workflows.js budgets`。比较各预算的方向区间与压缩次数。非法预算拒绝。

### 交叠归档查询

`queryArchive` 的示例命令是 `node examples/workflows.js archives`。登记来源版本与方向，提交带覆盖范围的归档回执。每份回执的区间按现有草图能量界解释为它所覆盖的全部来源版本的合计能量；同向的相容性指各份回执可由同一组来源能量同时解释。按方向分别给出最紧区间，并区分来源覆盖不足（`under-covered`，缺失版本的界不足以收紧）和证据冲突（`conflict`，任何来源能量组合都无法同时解释）。每个指定来源版本只计一次，重复回执不重复计入，异注册或越界覆盖的回执被排除并报告。`queryArchiveAtStation` 复用同一分析，分站复核与集中结论一致。

### 清理前交接

`handoffPlan` 的示例命令是 `node examples/workflows.js handoff`。返回能在其他站点离线后按同一口径独立复现全部登记方向最紧范围的最小检查点集，检查点自带有效归档载荷；`replayHandoff` 可离线重放并得到相同结论。小于阈值时穷举求出最少份数并标记 `minimal`；`verifyHandoff` 接收原方案与后续补登或撤回回执，报告保留的检查点是否仍能复现当前结论，并区分撤回、更新、新增与方向差异。

## 源码职责

- `src/embedding.js` 检验嵌入维度和数值。
- `src/dot.js` 计算向量点积。
- `src/norm.js` 提供向量范数。
- `src/basis.js` 构造特征基的初始单位矩阵。
- `src/row-gram.js` 构造草图行 Gram 矩阵。
- `src/pivot.js` 选取尚未消去的枢轴。
- `src/rotate.js` 施加对称 Jacobi 旋转。
- `src/jacobi.js` 逐轮对角化小矩阵。
- `src/reconstruct.js` 将行空间特征向量映射回坐标。
- `src/spectrum.js` 组装排序后的谱分量。
- `src/shrink.js` 统一收缩平方奇异值。
- `src/insert.js` 按行预算压缩草图。
- `src/config.js` 校验维度和行预算。
- `src/source.js` 校验分片身份。
- `src/accum.js` 将观测计数与输入能量入账。
- `src/sketch.js` 管理可变草图状态。
- `src/restore.js` 检查快照并恢复状态。
- `src/lineage.js` 检验分片覆盖是否相交。
- `src/combine.js` 合并兼容草图及误差。
- `src/bilinear.js` 估计草图的双线性形式。
- `src/bound.js` 把压缩损失换算成方向界。
- `src/query.js` 估计方向能量区间。
- `src/axes.js` 读出近似主轴。
- `src/project.js` 计算坐标和重建残差。
- `src/score.js` 统计保留能量。
- `src/components.js` 逐坐标查询能量区间。
- `src/serialize.js` 编码和解码版本化快照。
- `src/batch-shards.js` 分片摄入后逐步合并。
- `src/budget-study.js` 比较多档行预算。
- `src/registry.js` 校验归档登记与来源版本。
- `src/receipt.js` 校验归档回执并物化方向区间。
- `src/lp.js` 求解来源能量线性约束。
- `src/archive-eval.js` 按方向评估交叠归档并比较结论。
- `src/query-archive.js` 集中与分站交叠归档查询。
- `src/handoff.js` 生成清理交接方案并复核后续回执。
- `src/index.js` 暴露对外入口。
