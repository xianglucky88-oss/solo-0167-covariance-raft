# Covariance Raft · 流式协方差草图

在固定草图行预算内吸收嵌入向量，合并不相交分片并给出方向能量近似与损失界。

`Sketch(width, budget, shardId)` 接收有限的定长数值向量，要求 `2 ≤ budget ≤ min(width,64)`。草图处理未中心化的二阶矩。满预算时经行 Gram 阵的 Jacobi 对角化缩小平方奇异值，保留压缩行及累计损失。

## 运行

需要 Node.js 20 或更新版本。在仓库根目录执行以下命令。

```sh
npm run build
npm run example
node examples/workflows.js ingestion
```

`src/index.js` 为公共 ES module 入口，`examples/workflows.js` 包含完整调用示例，`.project-runtime.json` 列出可独立运行的工作流。输入约束及模块职责见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
