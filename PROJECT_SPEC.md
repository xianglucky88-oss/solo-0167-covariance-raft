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

### 残缺向量分站重建

`stationRebuild` 的示例命令是 `node examples/workflows.js station-rebuild`（别名 `rebuild`、`station-rebuild`）。在封存草图的有序主方向前缀上重建残缺向量：

- `directionsFromSnapshot(snapshot, rank?)` 经既有 `axes` 取按草图谱降序排列的单位主方向，次序不得重排；可用条数至多 `budget-1`。
- `reconstructIncomplete({ directions, readings|model, measured, maxNorm, maxSquaredError })` 中 `maxNorm` 是重建向量欧氏范数上限（非平方），`maxSquaredError` 是实测坐标总平方误差上限。对 `k=0..K` 依次判定前缀子空间 `U_k` 是否存在满足两项限制的组合，返回 `minDirections`（最少主方向数；含 `0`）、`rankChecks` 与 `unmeasuredRanges`（每个未测坐标 `[lower, upper]` 最紧支撑范围）。全部维数不可行时 `feasible:false`、`minDirections:null`。
- 区间由凸二次约束交集上的线性支撑求得：误差集合内最小范数点决定秩可行性；端点枚举单约束激活候选与双约束交点（特征模态 + `t,β` 求根 + Newton 精制），零误差退化情形退化为最小二乘单点。
- `ReadingLedger(width,{disputed,readings})` 是读数当前生效版本的权威：每个坐标登记唯一负责站；`disputed` 为固定的预登记争议坐标清单；`submitReceipt` 只接受争议坐标的其他站复测且先置 `pending`；`confirmReceipt(id,{by})` 仅当 `by===owner` 时以复测值替换旧读数并递增版本，非负责站确认、重复确认、给非争议坐标提交均抛 `RangeError`；`effectiveReading/effectiveReadings/readingHistory/audit/snapshot/fromSnapshot` 供复核查明当前读数与来源链。
- `createStationHandover({station,directions,entries,disputed})` 生成单站交接包：非争议坐标只含 `G=Σa_i a_iᵀ`、`h=Σa_i y_i`、`q=Σy²` 与计数（`O(K²)` 个数值），争议坐标带当前读数快照；包带主方向数与次序指纹。`handoverSize` 度量体积；`assembleHandoverModel` 汇总各包并以台账中争议坐标的当前生效值补齐争议贡献，指纹不一致、重复站、形状不符均拒绝。
- `StationRebuildSession` 串起台账、交接包与报告：`report({distributed})` 在分站装配路径与集中同版有效读数路径间切换，二者数值一致；`receiveReceipt` 只登记，`confirmReceipt` 返回 `classifyRebuildOutcome` 三态 `usable`（原维数仍可用）、`expand`（需要更多主方向，附 `requiredDirections`）、`infeasible`（用尽 K 仍无可行重建）。
- 复杂度约定：可用主方向数 K 与争议清单 |D| 固定时，单站交接包数值个数为 `O(K²+|D|)`，不随该站实测坐标数增长；交接后非争议逐条读数不在包内、无法再取回。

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
- `src/incomplete.js` 封存主方向次序、两项限制下的最少维数搜索与未测坐标最紧区间。
- `src/readings.js` 读数台账、争议清单、复测回执与负责站确认裁决、来源链与快照。
- `src/handover.js` 单站充分统计量交接包、体积度量与多站装配。
- `src/station-rebuild.js` 分站重建会话与回执后三态结论。
- `src/index.js` 暴露对外入口。
