/**
 * State comparison for reusing the last composited frame. This never changes or snaps the animation state.
 *
 * 浮点输入按约 1e-6 的相对精度（20 位有效位）比较，绝对值小于 1e-9 的按 0 比较。按 float32 逐位比较时，
 * 实际运行中有两类变化让复用一直失效（详情页静止后仍要重绘十几秒）：
 * - 相机朝向、法线矩阵里本应为 0 的元素带着 ±1e-17 的舍入噪声，相机在双精度末位收敛期间每帧在 0 与 1e-17 之间跳；
 * - 指数逼近的相机、弹簧要很久才停在 float32 的最后一位，期间每帧只差 1 个最低位。
 * 两者对画面的影响都远小于一个像素。每帧都以当前值作比较基准，跨过量化边界即重绘，
 * 复用画面与当前状态的差距始终不超过一个量化步长，不会累积。
 */
const ABSOLUTE_FLOOR = 1e-9;
const SIGNIFICANT_BITS = 20;
function quantize(value: number) {
  if (!Number.isFinite(value)) return value;
  const magnitude = Math.abs(value);
  if (magnitude < ABSOLUTE_FLOOR) return 0;
  const step = 2 ** (Math.floor(Math.log2(magnitude)) - SIGNIFICANT_BITS);
  return Math.round(value / step) * step;
}
export class RenderState {
  private values: (number | string | undefined)[] = [];
  private cursor = 0;
  private changed = true;
  begin() { this.cursor = 0; }
  add(...values: (number | string | undefined)[]) {
    for (const value of values) {
      if (this.values[this.cursor] !== value) this.changed = true;
      this.values[this.cursor++] = value;
    }
  }
  floats(...values: (number | undefined)[]) {
    // GPU float inputs. IDs and monotonically increasing versions use
    // add() so long-running wallpapers never lose counter precision.
    this.add(...values.map(value => value === undefined ? undefined : quantize(value)));
  }
  end() {
    const changed = this.changed || this.values.length !== this.cursor;
    this.values.length = this.cursor;
    this.changed = false;
    return changed;
  }
  invalidate() { this.changed = true; }
}
