// 实测读数台账（复核方查明“哪份读数当前生效”的唯一权威）。
//
// 规则：
// - 每个已测坐标有且仅有一个负责站（owner），初始读数以该站登记；
// - disputed 为开工前预登记的争议坐标清单，固定不变；只有争议坐标允许出现复测回执；
// - 其他站提交的复测回执先进入 pending；只有负责站确认（confirmReceipt 的 by 等于 owner）
//   后，复测值才成为当前生效读数，旧读数保留在 history 中可追溯；
// - 非负责站确认、重复确认、给非争议坐标提交回执都会抛出 RangeError。

import { sourceId } from './source.js';

export const LEDGER_VERSION = 1;

function coordinateId(value, width) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= width) {
    throw new RangeError('坐标必须是 [0, width) 内的安全整数');
  }
  return value;
}

function readingValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e100) {
    throw new RangeError('读数必须是有限数值且绝对值不超过 1e100');
  }
  return value;
}

function clone(value) { return structuredClone(value); }

export class ReadingLedger {
  #width;
  #disputed;
  #records = new Map(); // coordinate -> record
  #receipts = new Map(); // receiptId -> receipt
  #receiptSeq = 0;
  #globalVersion = 0;

  constructor(width, options = {}) {
    if (!Number.isSafeInteger(width) || width < 2) throw new RangeError('无效的向量维数');
    this.#width = width;
    const disputed = options.disputed ?? [];
    if (!Array.isArray(disputed)) throw new RangeError('争议坐标清单必须是数组');
    const set = new Set();
    for (const coord of disputed) {
      const id = coordinateId(coord, width);
      if (set.has(id)) throw new RangeError(`争议坐标 ${id} 重复预登记`);
      set.add(id);
    }
    this.#disputed = set;
    if (options.readings) this.registerReadings(options.readings);
  }

  get width() { return this.#width; }
  get version() { return this.#globalVersion; }

  // 登记一条初始实测读数；station 即该坐标的负责站。
  addReading(entry) {
    if (!entry || typeof entry !== 'object') throw new RangeError('读数条目无效');
    const coordinate = coordinateId(entry.coordinate, this.#width);
    if (this.#records.has(coordinate)) throw new RangeError(`坐标 ${coordinate} 已有负责站读数`);
    const value = readingValue(entry.value);
    const owner = sourceId(entry.station);
    const record = {
      coordinate,
      owner,
      disputed: this.#disputed.has(coordinate),
      revision: 0,
      current: { value, revision: 0, source: 'initial', receiptId: null, station: owner, confirmedBy: null },
      history: [{ kind: 'initial', revision: 0, value, station: owner }],
    };
    this.#records.set(coordinate, record);
    return this.effectiveReading(coordinate);
  }

  registerReadings(entries) {
    if (!Array.isArray(entries)) throw new RangeError('读数清单必须是数组');
    for (const entry of entries) this.addReading(entry);
    return this;
  }

  isDisputed(coordinate) { return this.#disputed.has(coordinateId(coordinate, this.#width)); }
  disputedCoordinates() { return [...this.#disputed].sort((a, b) => a - b); }
  measuredCoordinates() { return [...this.#records.keys()].sort((a, b) => a - b); }
  ownerOf(coordinate) {
    const record = this.#records.get(coordinateId(coordinate, this.#width));
    if (!record) throw new RangeError(`坐标 ${coordinate} 没有登记读数`);
    return record.owner;
  }

  // 提交复测回执（可由其他站发起）；不改变当前生效读数。
  submitReceipt(input = {}) {
    const coordinate = coordinateId(input.coordinate, this.#width);
    const record = this.#records.get(coordinate);
    if (!record) throw new RangeError(`坐标 ${coordinate} 未测，不能提交复测`);
    if (!record.disputed) throw new RangeError(`坐标 ${coordinate} 不在预登记争议清单中，不接受逐条复测回执`);
    const station = sourceId(input.station);
    const value = readingValue(input.value);
    let id = input.id;
    if (id === undefined || id === null || id === '') {
      this.#receiptSeq += 1;
      id = `receipt-${this.#receiptSeq}`;
    } else if (typeof id !== 'string' || !id.trim()) {
      throw new RangeError('回执编号无效');
    }
    if (this.#receipts.has(id)) throw new RangeError(`回执编号 ${id} 已存在`);
    const receipt = {
      id, coordinate, measuringStation: station, value,
      status: 'pending', confirmedBy: null,
    };
    this.#receipts.set(id, receipt);
    record.history.push({ kind: 'receipt-submitted', receiptId: id, value, station });
    return clone(receipt);
  }

  // 负责站确认回执；只有 owner 身份匹配才用复测值替换旧读数。
  confirmReceipt(receiptId, confirmation = {}) {
    const receipt = this.#receipts.get(receiptId);
    if (!receipt) throw new RangeError(`未知回执 ${receiptId}`);
    if (receipt.status !== 'pending') throw new RangeError(`回执 ${receiptId} 已处理（${receipt.status}）`);
    const record = this.#records.get(receipt.coordinate);
    const by = sourceId(confirmation.by);
    if (by !== record.owner) {
      throw new RangeError(`回执 ${receiptId} 只能由坐标 ${receipt.coordinate} 的负责站 ${record.owner} 确认`);
    }
    receipt.status = 'confirmed';
    receipt.confirmedBy = by;
    record.revision += 1;
    record.current = {
      value: receipt.value, revision: record.revision, source: 'receipt',
      receiptId: receipt.id, station: receipt.measuringStation, confirmedBy: by,
    };
    record.history.push({
      kind: 'confirmed', revision: record.revision, receiptId: receipt.id,
      value: receipt.value, measuringStation: receipt.measuringStation, confirmedBy: by,
    });
    this.#globalVersion += 1;
    return { receipt: clone(receipt), reading: this.effectiveReading(receipt.coordinate), version: this.#globalVersion };
  }

  // 负责站驳回回执；当前读数不变。
  rejectReceipt(receiptId, decision = {}) {
    const receipt = this.#receipts.get(receiptId);
    if (!receipt) throw new RangeError(`未知回执 ${receiptId}`);
    if (receipt.status !== 'pending') throw new RangeError(`回执 ${receiptId} 已处理（${receipt.status}）`);
    const record = this.#records.get(receipt.coordinate);
    const by = sourceId(decision.by);
    if (by !== record.owner) throw new RangeError('只有负责站可以驳回回执');
    receipt.status = 'rejected';
    receipt.confirmedBy = by;
    record.history.push({ kind: 'rejected', receiptId: receipt.id, confirmedBy: by, reason: decision.reason ?? null });
    return clone(receipt);
  }

  // 便捷流程：登记一条已由负责站确认的复测（模拟完整回执到达）。
  recordConfirmedReceipt(input = {}) {
    const receipt = this.submitReceipt(input);
    return this.confirmReceipt(receipt.id, { by: input.confirmedBy ?? this.ownerOf(receipt.coordinate) });
  }

  getReceipt(receiptId) {
    const receipt = this.#receipts.get(receiptId);
    return receipt ? clone(receipt) : null;
  }

  receipts(filter = {}) {
    return [...this.#receipts.values()]
      .filter(r => (filter.coordinate === undefined || r.coordinate === filter.coordinate) &&
        (filter.status === undefined || r.status === filter.status))
      .map(clone)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  // 复核入口：查明某坐标当前生效的是哪份读数及其来源链。
  effectiveReading(coordinate) {
    const record = this.#records.get(coordinateId(coordinate, this.#width));
    if (!record) throw new RangeError(`坐标 ${coordinate} 没有读数`);
    return {
      coordinate: record.coordinate,
      owner: record.owner,
      disputed: record.disputed,
      ...clone(record.current),
    };
  }

  // 别名：当前生效读数。
  currentReading(coordinate) { return this.effectiveReading(coordinate); }
  getEffectiveReading(coordinate) { return this.effectiveReading(coordinate); }
  // 别名：提交复测回执。
  addReceipt(input) { return this.submitReceipt(input); }

  effectiveValue(coordinate) { return this.effectiveReading(coordinate).value; }

  // 同一版有效读数的集中视图：{ coordinate: value }。
  effectiveReadings() {
    const out = {};
    for (const record of this.#records.values()) out[record.coordinate] = record.current.value;
    return out;
  }

  // 某坐标的完整读数/回执历史（含被替代的旧读数与待决回执）。
  readingHistory(coordinate) {
    const record = this.#records.get(coordinateId(coordinate, this.#width));
    if (!record) throw new RangeError(`坐标 ${coordinate} 没有读数`);
    return { coordinate: record.coordinate, owner: record.owner, disputed: record.disputed, history: clone(record.history) };
  }

  // 复核审计视图：全部坐标的当前生效读数、来源与历史，以及全部回执。
  audit() {
    return {
      version: LEDGER_VERSION,
      width: this.#width,
      globalVersion: this.#globalVersion,
      disputed: this.disputedCoordinates(),
      coordinates: this.measuredCoordinates().map(coord => ({
        ...this.effectiveReading(coord),
        history: clone(this.#records.get(coord).history),
      })),
      receipts: this.receipts(),
    };
  }

  snapshot() { return clone(this.audit()); }

  static fromSnapshot(state) {
    if (!state || state.version !== LEDGER_VERSION || !Number.isSafeInteger(state.width)) {
      throw new RangeError('无效的读数台账快照');
    }
    const ledger = new ReadingLedger(state.width, { disputed: state.disputed ?? [] });
    for (const entry of state.coordinates ?? []) {
      ledger.addReading({ coordinate: entry.coordinate, value: entry.value ?? entry.current?.value, station: entry.owner });
    }
    // 重放回执链以恢复待决/已决状态与版本。
    for (const receipt of state.receipts ?? []) {
      const submitted = ledger.submitReceipt({
        id: receipt.id, coordinate: receipt.coordinate, station: receipt.measuringStation, value: receipt.value,
      });
      if (receipt.status === 'confirmed') ledger.confirmReceipt(submitted.id, { by: receipt.confirmedBy });
      else if (receipt.status === 'rejected') ledger.rejectReceipt(submitted.id, { by: receipt.confirmedBy });
    }
    return ledger;
  }
}

// 函数式别名，便于以纯数据方式使用。
export function createReadingLedger(width, options) { return new ReadingLedger(width, options); }
export function effectiveReadingsOf(ledger) { return ledger.effectiveReadings(); }
